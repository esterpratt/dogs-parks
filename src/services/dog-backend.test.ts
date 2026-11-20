import { beforeEach, expect, it, vi } from 'vitest';

const { from, getClientCompatibility } = vi.hoisted(() => ({
  from: vi.fn(),
  getClientCompatibility: vi.fn(),
}));
vi.mock('./supabase-client', () => ({ supabase: { from } }));
vi.mock('./dog-ownership', () => ({ getClientCompatibility }));

beforeEach(() => {
  vi.resetModules();
  from.mockReset();
  getClientCompatibility.mockReset();
  getClientCompatibility.mockResolvedValue({
    p_client_build: 14,
    p_client_platform: 'IOS',
  });
});

const setProbeResult = (
  data: { enabled: boolean; minimum_build: number } | null,
  error: { code: string } | null = null,
) => {
  const single = vi.fn().mockResolvedValue({ data, error });
  const platformFilter = vi.fn().mockReturnValue({ single });
  const featureFilter = vi.fn().mockReturnValue({ eq: platformFilter });
  const select = vi.fn().mockReturnValue({ eq: featureFilter });
  from.mockReturnValue({ select });
  return { featureFilter, platformFilter, select };
};

// A pre-ownership server has no compatibility table and must keep solo calls.
it.each(['42P01', 'PGRST205'])(
  'uses the legacy dog API when the table is absent (%s)',
  async (code) => {
    setProbeResult(null, { code });
    const { usesLegacyDogBackend } = await import('./dog-backend');

    await expect(usesLegacyDogBackend()).resolves.toBe(true);
    await expect(usesLegacyDogBackend()).resolves.toBe(true);
    expect(from).toHaveBeenCalledTimes(1);
  },
);

it('keeps web photo and dog calls on the legacy API while its switch is disabled', async () => {
  getClientCompatibility.mockResolvedValue({
    p_client_build: 1,
    p_client_platform: 'WEB',
  });
  const probe = setProbeResult({ enabled: false, minimum_build: 0 });
  const { usesLegacyDogBackend } = await import('./dog-backend');

  await expect(usesLegacyDogBackend()).resolves.toBe(true);
  expect(probe.select).toHaveBeenCalledWith('enabled,minimum_build');
  expect(probe.featureFilter).toHaveBeenCalledWith('feature', 'SHARED_DOG_OWNERSHIP');
  expect(probe.platformFilter).toHaveBeenCalledWith('platform', 'WEB');
});

it('uses the new API only when the platform is enabled for this build', async () => {
  setProbeResult({ enabled: true, minimum_build: 14 });
  const { usesLegacyDogBackend } = await import('./dog-backend');

  await expect(usesLegacyDogBackend()).resolves.toBe(false);
});

it('keeps an older installed build on the legacy API', async () => {
  setProbeResult({ enabled: true, minimum_build: 15 });
  const { usesLegacyDogBackend } = await import('./dog-backend');

  await expect(usesLegacyDogBackend()).resolves.toBe(true);
});

it('retries a denied probe instead of guessing an API version', async () => {
  setProbeResult(null, { code: '42501' });
  const { usesLegacyDogBackend } = await import('./dog-backend');

  await expect(usesLegacyDogBackend()).rejects.toEqual({ code: '42501' });
  setProbeResult({ enabled: false, minimum_build: 0 });
  await expect(usesLegacyDogBackend()).resolves.toBe(true);
});
