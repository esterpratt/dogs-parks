import { supabase } from './supabase-client';
import { getClientCompatibility } from './dog-ownership';

let backendCheck: Promise<boolean> | null = null;
let checkedAt = 0;
const BACKEND_CHECK_LIFETIME_MS = 60_000;

const checkBackend = async (): Promise<boolean> => {
  try {
    const { p_client_build: clientBuild, p_client_platform: platform } =
      await getClientCompatibility();
    // The platform switch stays off during the old-client photo overlap.
    // Table creation alone must not move this client to dog_images metadata.
    const { data, error } = await supabase
      .from('app_feature_compatibility')
      .select('enabled,minimum_build')
      .eq('feature', 'SHARED_DOG_OWNERSHIP')
      .eq('platform', platform)
      .single();
    if (!error && data) {
      checkedAt = Date.now();
      return !data.enabled || clientBuild < data.minimum_build;
    }
    if (error?.code === 'PGRST205' || error?.code === '42P01') {
      checkedAt = Date.now();
      return true;
    }
    throw error ?? new Error('Dog backend compatibility is unavailable');
  } catch (error) {
    // A transient error must be retryable instead of locking in a guess.
    backendCheck = null;
    throw error;
  }
};

const usesLegacyDogBackend = (): Promise<boolean> => {
  if (!backendCheck ||
      (checkedAt > 0 && Date.now() - checkedAt > BACKEND_CHECK_LIFETIME_MS)) {
    // Reprobe during a rollout so an open client can follow the explicit
    // platform enablement without requiring a restart.
    backendCheck = checkBackend();
  }
  return backendCheck;
};

export { usesLegacyDogBackend };
