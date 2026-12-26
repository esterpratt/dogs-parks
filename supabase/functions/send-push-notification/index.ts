// supabase/functions/send-push-notification/index.ts
import { serve } from 'https://deno.land/std/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js';
import { corsHeaders } from '../_shared/cors.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const FCM_SA_JSON = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON');

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE);

export enum NotificationType {
  FRIEND_REQUEST = 'friend_request',
  FRIEND_APPROVAL = 'friend_approval',
  PARK_INVITE = 'park_invite',
  PARK_INVITE_ACCEPT = 'park_invite_accept',
  PARK_INVITE_DECLINE = 'park_invite_decline',
  PARK_INVITE_CANCELLED = 'park_invite_cancelled',
}

interface WebhookRecord {
  id: string;
  receiver_id: string;
  type: string;
  title?: string | null;
  push_message?: string | null;
  app_message?: string | null;
  data?: Record<string, unknown> | null;
  sender_id?: string | null;
}

interface NotificationPreferencesRow {
  muted: boolean | null;
  dog_ownership: boolean | null;
  friend_request: boolean | null;
  friend_approval: boolean | null;
  park_invite: boolean | null;
  park_invite_accept: boolean | null;
  park_invite_decline: boolean | null;
  park_invite_cancelled: boolean | null;
}

interface ServiceAccountCredentials {
  type: string;
  project_id: string;
  private_key_id: string;
  private_key: string;
  client_email: string;
  client_id: string;
  auth_uri: string;
  token_uri: string;
  auth_provider_x509_cert_url: string;
  client_x509_cert_url: string;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return ok({ ok: true });
  }

  if (req.method !== 'POST') {
    return ok({ error: 'Method not allowed' }, 405);
  }

  // The database webhook uses the service-role bearer. An ordinary signed-in
  // user must never be able to trigger a privileged notification delivery.
  if (!SERVICE_ROLE || req.headers.get('Authorization') !== `Bearer ${SERVICE_ROLE}`) {
    return ok({ error: 'Service authentication required' }, 401);
  }

  try {
    if (!FCM_SA_JSON) {
      return err({ error: 'FCM service account not configured' }, 500);
    }

    const raw = await req.json();
    const record = normalizePayload(raw);
    const notificationId = record.id;

    // Build payload parts
    const senderName = await lookupUserName(record.sender_id || undefined);
    const dogName = record.type.startsWith('dog_')
      ? await lookupDogName(record.data)
      : undefined;
    // Persist the name while the dog is accessible, including for later history views.
    const notificationData = dogName
      ? { ...(record.data ?? {}), dog_name: dogName }
      : record.data ?? null;
    const { title, pushMessage, appMessage } = renderCopy(record.type, {
      senderName,
      dogName,
    });

    // ---- First-time-only UPDATE to mark the row ready (no title/null guard) ----
    const { error: readyErr, count: readyCount } = await supabase
      .from('notifications')
      .update({
        is_ready: true,
        title,
        push_message: record.push_message || pushMessage,
        app_message: record.app_message || appMessage,
        data: notificationData,
      })
      .eq('id', notificationId)
      .neq('is_ready', true)
      .select('id', { head: true, count: 'exact' });

    if (readyErr) {
      console.error('EF: update-to-ready failed', { notificationId, readyErr });
    }

    // ---- Idempotency: skip delivery work if already delivered ----
    {
      const { data: existing, error: loadErr } = await supabase
        .from('notifications')
        .select('id, delivered_at, delivery_attempts')
        .eq('id', notificationId)
        .maybeSingle();
      if (loadErr) {
        console.error('EF: load for idempotency failed', {
          notificationId,
          loadErr,
        });
      }
      if (existing?.delivered_at) {
        return ok({ message: 'Already delivered', id: notificationId });
      }
    }

    // ---- Preferences ----
    const { data: prefs, error: prefsErr } = await supabase
      .from('notifications_preferences')
      .select('muted, dog_ownership, friend_request, friend_approval, park_invite, park_invite_accept, park_invite_decline, park_invite_cancelled')
      .eq('user_id', record.receiver_id)
      .maybeSingle<NotificationPreferencesRow>();
    if (prefsErr) {
      console.error('EF: load prefs failed', {
        userId: record.receiver_id,
        prefsErr,
      });
    }

    if (prefs?.muted) {
      return ok({ message: 'Muted by user' });
    }

    const prefKey = getPrefKey(record.type);
    if (
      prefKey &&
      prefs &&
      (prefs as unknown as Record<string, boolean | null>)[prefKey] === false
    ) {
      return ok({ message: `Type '${record.type}' disabled by user` });
    }

    // ---- Device tokens ----
    const { data: tokens, error: tokensErr } = await supabase
      .from('device_tokens')
      .select('token')
      .eq('user_id', record.receiver_id);
    if (tokensErr) {
      console.error('EF: load tokens failed', {
        userId: record.receiver_id,
        tokensErr,
      });
    }

    if (!tokens?.length) {
      await incAttempts(notificationId);
      return err({ message: 'No device tokens' }, 404);
    }

    const unseenCount = await getUnseenCount(record.receiver_id);

    // ---- FCM payload base ----
    const messageBase = {
      notification: { title, body: pushMessage },
      data: objectToStringDict({
        type: record.type,
        ...(notificationData ?? {}),
        sender_id: record.sender_id || '',
        unseen_count: String(unseenCount),
      }),
      android: {
        priority: 'HIGH' as const,
        notification: {
          channel_id: 'default',
          default_sound: true,
          notification_count: null,
        },
      },
      apns: {
        headers: { 'apns-push-type': 'alert' },
        payload: {
          aps: {
            sound: 'default',
            badge: unseenCount,
          },
        },
      },
    };

    // ---- Send to all tokens ----
    const accessToken = await getAccessToken(FCM_SA_JSON);
    const cred = JSON.parse(FCM_SA_JSON) as ServiceAccountCredentials;

    let sent = 0;
    let failed = 0;

    await Promise.all(
      tokens.map(async (row) => {
        const res = await fetch(
          `https://fcm.googleapis.com/v1/projects/${cred.project_id}/messages:send`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: { ...messageBase, token: row.token },
            }),
          }
        );

        if (!res.ok) {
          failed++;
          const txt = await res.text().catch(() => '');
          if (isInvalidFcmTokenError(txt)) {
            await pruneTokenByValue(row.token);
          }
          return;
        }

        sent++;
      })
    );

    if (sent > 0) {
      const { error: deliveredErr } = await supabase
        .from('notifications')
        .update({ delivered_at: new Date().toISOString() })
        .eq('id', notificationId)
        .is('delivered_at', null);
      if (deliveredErr) {
        console.error('EF: set delivered_at failed', {
          notificationId,
          deliveredErr,
        });
      }
    } else {
      await incAttempts(notificationId);
    }

    return ok({
      success: true,
      sent,
      failed,
      total: tokens.length,
      unseenCount,
      readyFlipped: !!readyCount,
    });
  } catch (e) {
    console.error('send-push-notification error:', e);
    return err({ error: 'Internal server error' }, 500);
  }
});

/* ---------------- helpers ---------------- */

async function getUnseenCount(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { head: true, count: 'exact' })
    .eq('receiver_id', userId)
    .is('seen_at', null);

  if (error) {
    console.error('EF: getUnseenCount failed', { userId, error });
    return 0;
  }
  return count ?? 0;
}

function ok(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'content-type': 'application/json' },
  });
}

function err(payload: unknown, status = 500) {
  console.error(JSON.stringify(payload, null, 2));
  return ok(payload, status);
}

function normalizePayload(raw: unknown): WebhookRecord {
  const r = (raw as unknown)?.record ?? raw ?? {};
  return {
    id: r.id,
    receiver_id: r.receiver_id,
    type: r.type,
    title: r.title ?? null,
    push_message: r.push_message ?? null,
    app_message: r.app_message ?? null,
    data: r.data ?? null,
    sender_id: r.sender_id ?? null,
  } as WebhookRecord;
}

function getPrefKey(
  type: string
): keyof NotificationPreferencesRow | null {
  // Every ownership event follows the same push preference.
  if (type.startsWith('dog_')) {
    return 'dog_ownership';
  }
  switch (type) {
    case NotificationType.FRIEND_REQUEST: {
      return 'friend_request';
    }
    case NotificationType.FRIEND_APPROVAL: {
      return 'friend_approval';
    }
    case NotificationType.PARK_INVITE: {
      return 'park_invite';
    }
    case NotificationType.PARK_INVITE_ACCEPT: {
      return 'park_invite_accept';
    }
    case NotificationType.PARK_INVITE_DECLINE: {
      return 'park_invite_decline';
    }
    case NotificationType.PARK_INVITE_CANCELLED: {
      return 'park_invite_cancelled';
    }
    default: {
      return null;
    }
  }
}

async function lookupUserName(userId?: string): Promise<string> {
  if (!userId) {
    return 'Someone';
  }
  const { data, error } = await supabase
    .from('users')
    .select('name')
    .eq('id', userId)
    .maybeSingle();
  if (error) {
    console.error('EF: lookupUserName failed', { userId, error });
  }
  return data?.name || 'Someone';
}

async function lookupDogName(
  data?: Record<string, unknown> | null,
): Promise<string | undefined> {
  if (typeof data?.dog_name === 'string' && data.dog_name.trim()) {
    return data.dog_name.trim();
  }
  if (typeof data?.dog_id !== 'string') {
    return undefined;
  }
  const { data: dog, error } = await supabase
    .from('dogs')
    .select('name')
    .eq('id', data.dog_id)
    .maybeSingle();
  if (error) {
    console.error('EF: lookupDogName failed', { dogId: data.dog_id, error });
  }
  return typeof dog?.name === 'string' && dog.name.trim()
    ? dog.name.trim()
    : undefined;
}

// Push delivery has no recipient locale; keep these English strings in sync with the English catalog.
const ownershipPushCopy: Record<string, { title: string; message: string }> = {
  dog_ownership_invite_received: {
    title: "Ownership invitation",
    message: "{{name}} invited you to share ownership of {{dogName}}.",
  },
  dog_ownership_invite_accepted: {
    title: "Invitation accepted",
    message: "{{name}} accepted the ownership invitation.",
  },
  dog_ownership_invite_declined: {
    title: "Invitation declined",
    message: "{{name}} declined the ownership invitation.",
  },
  dog_ownership_invite_canceled: {
    title: "Invitation revoked",
    message: "{{name}} canceled the ownership invitation.",
  },
  dog_ownership_request_received: {
    title: "Ownership request",
    message: "{{name}} requested ownership of {{dogName}}.",
  },
  dog_ownership_request_approved: {
    title: "Request approved",
    message: "{{name}} approved your ownership request.",
  },
  dog_ownership_request_declined: {
    title: "Request declined",
    message: "{{name}} declined your ownership request.",
  },
  dog_ownership_request_canceled: {
    title: "Request withdrawn",
    message: "{{name}} canceled the ownership request.",
  },
  dog_owner_joined: {
    title: "New owner",
    message: "{{name}} is now a co-owner of {{dogName}}.",
  },
  dog_owner_left: {
    title: "Owner left",
    message: "{{name}} is no longer an owner of {{dogName}}.",
  },
  dog_primary_changed: {
    title: "Primary owner changed",
    message: "{{name}} changed the primary owner of {{dogName}}.",
  },
  dog_primary_transfer_offered: {
    title: "Primary role offer",
    message: "{{name}} offered you the primary role for {{dogName}}.",
  },
  dog_primary_transfer_accepted: {
    title: "Primary role accepted",
    message: "{{name}} accepted the primary role for {{dogName}}.",
  },
  dog_primary_transfer_declined: {
    title: "Primary role declined",
    message: "{{name}} declined the primary role.",
  },
  dog_primary_transfer_canceled: {
    title: "Primary role offer withdrawn",
    message: "{{name}} canceled the primary role offer.",
  },
  dog_deletion_consent_requested: {
    title: "Deletion approval requested",
    message: "{{name}} asked every owner to approve deleting {{dogName}}.",
  },
  dog_deletion_proposal_rejected: {
    title: "Deletion rejected",
    message: "{{name}} rejected the deletion proposal.",
  },
  dog_deletion_proposal_canceled: {
    title: "Deletion canceled",
    message: "{{name}} canceled the deletion proposal.",
  },
  dog_deletion_proposal_expired: {
    title: "Deletion proposal expired",
    message: "The proposal to delete {{dogName}} expired without unanimous approval.",
  },
  dog_deletion_completed: {
    title: "Deletion completed",
    message: "{{dogName}} was deleted after every owner approved.",
  },
};

function renderCopy(type: string, vars: { senderName?: string; dogName?: string }) {
  const who = vars.senderName || 'Someone';
  const ownershipCopy = ownershipPushCopy[type];
  if (ownershipCopy) {
    // In-app copy uses the viewer's locale; push currently uses English server copy.
    const dogName = vars.dogName?.trim();
    const title = ownershipCopy.title.replaceAll('{{name}}', who);
    const message = ownershipCopy.message
      .replaceAll('{{name}}', who)
      .replaceAll('{{dogName}}', dogName || 'the dog');
    return {
      title: dogName ? `${title} · ${dogName}` : title,
      pushMessage: message,
      appMessage: message,
    };
  }
  switch (type) {
    case NotificationType.FRIEND_REQUEST: {
      return {
        title: `${who} sent you a friend request`,
        pushMessage: 'Open KlavHub to respond',
        appMessage: 'Click to respond',
      };
    }
    case NotificationType.FRIEND_APPROVAL: {
      return {
        title: `${who} accepted your friend request`,
        pushMessage: 'You are now friends',
        appMessage: 'You are now friends!',
      };
    }
    case NotificationType.PARK_INVITE: {
      return {
        title: `${who} invited you to a park`,
        pushMessage: 'Open KlavHub to respond',
        appMessage: 'Click to respond',
      };
    }
    case NotificationType.PARK_INVITE_ACCEPT: {
      return {
        title: `${who} accepted your park event invitation`,
        pushMessage: 'Open KlavHub to view the details',
        appMessage: 'Click to view the details',
      };
    }
    case NotificationType.PARK_INVITE_DECLINE: {
      return {
        title: `${who} declined your park event invitation`,
        pushMessage: 'Open KlavHub to view the details',
        appMessage: 'Click to view the details',
      };
    }
    case NotificationType.PARK_INVITE_CANCELLED: {
      return {
        title: 'Park event invitation was cancelled',
        pushMessage: 'Open KlavHub to view the details',
        appMessage: 'Click to view the details',
      };
    }
    default: {
      return { title: 'Notification', pushMessage: '', appMessage: '' };
    }
  }
}

function objectToStringDict(obj: Record<string, unknown>) {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    out[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  return out;
}

async function pruneTokenByValue(token: string) {
  const { error } = await supabase
    .from('device_tokens')
    .delete()
    .eq('token', token);
  if (error) {
    console.error('EF: pruneTokenByValue failed', { error });
  }
}

async function incAttempts(notificationId?: string) {
  if (!notificationId) {
    return;
  }
  const { data, error } = await supabase
    .from('notifications')
    .select('delivery_attempts')
    .eq('id', notificationId)
    .maybeSingle();
  if (error) {
    console.error('EF: incAttempts load failed', { notificationId, error });
    return;
  }
  const attempts = (data?.delivery_attempts ?? 0) + 1;
  const { error: updErr } = await supabase
    .from('notifications')
    .update({ delivery_attempts: attempts })
    .eq('id', notificationId);
  if (updErr) {
    console.error('EF: incAttempts update failed', { notificationId, updErr });
  }
}

function isInvalidFcmTokenError(body: string): boolean {
  return (
    /\bUNREGISTERED\b/.test(body) ||
    /\bNOT_FOUND\b/.test(body) ||
    /APNS_TOKEN_INVALID/i.test(body) ||
    (/\bINVALID_ARGUMENT\b/.test(body) &&
      /not found|Invalid registration/i.test(body))
  );
}

/* ---- FCM OAuth (service account) ---- */
function pemToDer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const raw = atob(b64);
  const buf = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    buf[i] = raw.charCodeAt(i);
  }
  return buf.buffer;
}

async function getAccessToken(serviceAccountJson: string): Promise<string> {
  const cred = JSON.parse(serviceAccountJson) as ServiceAccountCredentials;
  const now = Math.floor(Date.now() / 1000);

  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: cred.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  };

  const encode = (o: unknown) =>
    btoa(JSON.stringify(o))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');

  const unsigned = `${encode(header)}.${encode(payload)}`;

  const der = pemToDer(cred.private_key.replace(/\\n/g, '\n'));
  const key = await crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      key,
      new TextEncoder().encode(unsigned)
    )
  );
  const sigB64 = btoa(String.fromCharCode(...signature))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');

  const jwt = `${unsigned}.${sigB64}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  if (!res.ok) {
    throw new Error(
      `OAuth token exchange failed: ${res.status} ${await res.text()}`
    );
  }
  const json = await res.json();
  return json.access_token as string;
}
