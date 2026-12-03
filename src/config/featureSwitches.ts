/**
 * MCB Feature Switches (Circuit Breakers)
 * ---------------------------------------
 * Toggle experimental or newly added features on/off without touching
 * core application logic. Add a new flag here whenever introducing a
 * major creative feature so it stays isolated from existing workflows.
 */
import { secureStorage } from '../lib/secureStorage';

export const FEATURE_SWITCHES = {
  /** Dynamic math generation inside Custom Test Builder */
  CUSTOM_TEST_DYNAMIC_MODE: true,
  /** Mobile compact overflow menu in Test Creator Studio */
  STUDIO_MOBILE_OVERFLOW_MENU: true,
  /** Bottom-right unpin & borderless live pill on Master Hero Banners */
  MASTER_BANNER_BOTTOM_CONTROLS: true,
  /** Offload leaderboards & cohort analytics from Firestore to Cloudflare TestLeaderboardDO */
  CLOUDFLARE_LEADERBOARDS: true,
  /** Offload remedial directives & batch enrollments from Firestore to Cloudflare D1 */
  CLOUDFLARE_REMEDIAL_D1: true,
  /** Offload public question catalogs, batch manifests, storefront & announcements to Cloudflare D1 + Edge Cache */
  CLOUDFLARE_CATALOGS_D1: true,
  /** Offload global published master test catalog (MASTER_CATALOG) to Cloudflare Workers KV + Edge Cache */
  CLOUDFLARE_PUBLISHED_CATALOG_KV: true,
  /** Export Master Console per-test cohort reports directly to Google Sheets via drive.file */
  MASTER_SHEETS_EXPORT: true,
  /** Reuse & update the same linked Google Sheet per test on click instead of creating duplicates */
  MASTER_SHEETS_LINKED_SYNC: true,
  /** Show encrypted Cloudflare Worker -> Google Apps Script bridge sync action in Master Console */
  MASTER_APPS_SCRIPT_BRIDGE: true,
} as const;

export type FeatureSwitchKey = keyof typeof FEATURE_SWITCHES;

function parseBuildFeatureOverrides(): Partial<Record<FeatureSwitchKey, boolean>> {
  try {
    const raw = (import.meta as any).env?.VITE_FEATURE_SWITCHES_JSON;
    if (raw && typeof raw === 'string') {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return parsed as Partial<Record<FeatureSwitchKey, boolean>>;
      }
    }
  } catch {
    // Ignore malformed build-time feature overrides
  }
  return {};
}

const BUILD_FEATURE_OVERRIDES = parseBuildFeatureOverrides();

/**
 * Safely checks whether a feature circuit is enabled.
 * Priority: runtime localStorage debug override -> build-time white-label spec -> default switch.
 */
export function isFeatureEnabled(key: FeatureSwitchKey): boolean {
  try {
    if (typeof window !== 'undefined') {
      const override = secureStorage.getItem(`mcb_override_${key}`);
      if (override === 'true') return true;
      if (override === 'false') return false;
    }
  } catch {
    // Ignore storage access issues in restricted contexts
  }
  if (typeof BUILD_FEATURE_OVERRIDES[key] === 'boolean') {
    return BUILD_FEATURE_OVERRIDES[key] as boolean;
  }
  return FEATURE_SWITCHES[key];
}
