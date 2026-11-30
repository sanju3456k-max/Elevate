import { db, sanitizeForFirestore } from './firebase';
import { APP_BRAND } from '../config/appBrand';
import { STATIC_INSTITUTES_REGISTRY } from '../config/institutesRegistry';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';

export interface InstituteFirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  firestoreDatabaseId?: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export interface MasterWorkspace {
  id: string;
  name: string;
  slug?: string;
  ownerEmail: string;
  teamAdminEmails: string[];
  logoUrl?: string;
  primaryColor?: string;
  packageName?: string;
  apkDownloadUrl?: string;
  apkVersion?: string;
  allowIosPwa?: boolean;
  iosAllowedStudentEmails?: string[];
  firebaseWebConfig?: InstituteFirebaseWebConfig;
  createdAt: string;
  updatedAt: string;
}

import { APP_BRAND } from '../config/appBrand';

export const PRIMARY_WORKSPACE_ID = APP_BRAND.instituteId || 'ws_primary';
export const MASTER_WORKSPACES_CACHE_KEY = 'elevate_master_workspaces_v1';
export const ACTIVE_WORKSPACE_PREF_KEY = 'elevate_active_master_workspace_id';

export const ROOT_SUPER_ADMIN_EMAILS = [
  APP_BRAND.ownerEmail,
];

const DEFAULT_PRIMARY_WORKSPACE: MasterWorkspace = {
  id: PRIMARY_WORKSPACE_ID,
  name: APP_BRAND.activeInstituteLabel || (APP_BRAND.isWhiteLabel ? APP_BRAND.name : 'Elevate'),
  ownerEmail: APP_BRAND.ownerEmail,
  teamAdminEmails: [],
  firebaseWebConfig: (APP_BRAND.firebaseConfig as any) || undefined,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export function normalizeEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase();
}

export function isRootSuperAdmin(email?: string | null): boolean {
  const norm = normalizeEmail(email);
  if (!norm) return false;
  return ROOT_SUPER_ADMIN_EMAILS.some((e) => e.toLowerCase() === norm);
}

function normalizeWorkspace(raw: any): MasterWorkspace {
  const ownerEmail = normalizeEmail(raw?.ownerEmail);
  const rawTeam = Array.isArray(raw?.teamAdminEmails) ? raw.teamAdminEmails : [];
  const teamSet = new Set<string>();
  rawTeam.forEach((em: any) => {
    const clean = normalizeEmail(typeof em === 'string' ? em : '');
    if (clean && clean !== ownerEmail) {
      teamSet.add(clean);
    }
  });
  const rawIosStudents = Array.isArray(raw?.iosAllowedStudentEmails) ? raw.iosAllowedStudentEmails : [];
  const iosStudentSet = new Set<string>();
  rawIosStudents.forEach((em: any) => {
    const clean = normalizeEmail(typeof em === 'string' ? em : '');
    if (clean) iosStudentSet.add(clean);
  });
  return {
    id: String(raw?.id || PRIMARY_WORKSPACE_ID),
    name: String(raw?.name || 'Master Institute'),
    slug: raw?.slug ? String(raw.slug) : undefined,
    ownerEmail: ownerEmail || DEFAULT_PRIMARY_WORKSPACE.ownerEmail,
    teamAdminEmails: Array.from(teamSet),
    logoUrl: raw?.logoUrl ? String(raw.logoUrl) : undefined,
    primaryColor: raw?.primaryColor ? String(raw.primaryColor) : undefined,
    packageName: raw?.packageName ? String(raw.packageName) : undefined,
    apkDownloadUrl: raw?.apkDownloadUrl ? String(raw.apkDownloadUrl) : undefined,
    apkVersion: raw?.apkVersion ? String(raw.apkVersion) : undefined,
    allowIosPwa: Boolean(raw?.allowIosPwa),
    iosAllowedStudentEmails: Array.from(iosStudentSet),
    firebaseWebConfig: raw?.firebaseWebConfig || undefined,
    createdAt: raw?.createdAt || new Date().toISOString(),
    updatedAt: raw?.updatedAt || new Date().toISOString(),
  };
}

function mergeWithStaticWorkspaces(list: MasterWorkspace[]): MasterWorkspace[] {
  const byId = new Map<string, MasterWorkspace>();
  for (const reg of STATIC_INSTITUTES_REGISTRY) {
    byId.set(reg.id, normalizeWorkspace(reg));
  }
  for (const ws of list) {
    const norm = normalizeWorkspace(ws);
    const existing = byId.get(norm.id);
    byId.set(
      norm.id,
      existing
        ? {
            ...existing,
            ...norm,
            ownerEmail: norm.ownerEmail || existing.ownerEmail,
            teamAdminEmails: norm.teamAdminEmails.length > 0 ? norm.teamAdminEmails : existing.teamAdminEmails,
            slug: norm.slug || existing.slug,
            logoUrl: norm.logoUrl || existing.logoUrl,
            apkDownloadUrl: norm.apkDownloadUrl || existing.apkDownloadUrl,
            firebaseWebConfig: norm.firebaseWebConfig || existing.firebaseWebConfig,
            packageName: norm.packageName || existing.packageName,
          }
        : norm
    );
  }
  if (
    (APP_BRAND.isLockedApk || APP_BRAND.isLockedPwa || APP_BRAND.isWebInstituteActive) &&
    APP_BRAND.instituteId &&
    !byId.has(APP_BRAND.instituteId)
  ) {
    byId.set(
      APP_BRAND.instituteId,
      normalizeWorkspace({
        id: APP_BRAND.instituteId,
        name: APP_BRAND.name,
        ownerEmail: APP_BRAND.ownerEmail,
        logoUrl: APP_BRAND.logoUrl,
        teamAdminEmails: [],
      })
    );
  }
  if (!byId.has(PRIMARY_WORKSPACE_ID)) {
    byId.set(PRIMARY_WORKSPACE_ID, DEFAULT_PRIMARY_WORKSPACE);
  }
  const merged = Array.from(byId.values());
  merged.sort((a, b) => (a.id === PRIMARY_WORKSPACE_ID ? -1 : b.id === PRIMARY_WORKSPACE_ID ? 1 : 0));
  return merged;
}

export function getCachedMasterWorkspaces(): MasterWorkspace[] {
  try {
    const raw = localStorage.getItem(MASTER_WORKSPACES_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return mergeWithStaticWorkspaces(parsed.map(normalizeWorkspace));
      }
    }
  } catch {}
  return mergeWithStaticWorkspaces([DEFAULT_PRIMARY_WORKSPACE]);
}

export function saveCachedMasterWorkspaces(workspaces: MasterWorkspace[]): void {
  try {
    const normalized = workspaces.map(normalizeWorkspace);
    localStorage.setItem(MASTER_WORKSPACES_CACHE_KEY, JSON.stringify(normalized));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('master-workspaces-updated', { detail: { workspaces: normalized } }));
    }
  } catch {}
}

export function isMasterWorkspaceMember(email?: string | null): boolean {
  const norm = normalizeEmail(email);
  if (!norm) return false;
  if (isRootSuperAdmin(norm)) return true;
  const workspaces = getCachedMasterWorkspaces();
  return workspaces.some(
    (ws) => ws.ownerEmail === norm || ws.teamAdminEmails.includes(norm)
  );
}

export function getWorkspacesForUser(email?: string | null): MasterWorkspace[] {
  const norm = normalizeEmail(email);
  const all = getCachedMasterWorkspaces();
  if (!norm) return [];
  if (isRootSuperAdmin(norm)) {
    return all;
  }
  return all.filter((ws) => ws.ownerEmail === norm || ws.teamAdminEmails.includes(norm));
}

export function getActiveWorkspaceForUser(
  email?: string | null,
  preferredWorkspaceId?: string | null
): MasterWorkspace | null {
  const accessible = getWorkspacesForUser(email);
  if (accessible.length === 0) return null;

  if (preferredWorkspaceId) {
    const match = accessible.find((w) => w.id === preferredWorkspaceId);
    if (match) return match;
  }

  try {
    const savedPref = localStorage.getItem(ACTIVE_WORKSPACE_PREF_KEY);
    if (savedPref) {
      const match = accessible.find((w) => w.id === savedPref);
      if (match) return match;
    }
  } catch {}

  const norm = normalizeEmail(email);
  const owned = accessible.find((w) => w.ownerEmail === norm);
  return owned || accessible[0];
}

export function setPreferredWorkspaceId(workspaceId: string): void {
  try {
    localStorage.setItem(ACTIVE_WORKSPACE_PREF_KEY, workspaceId);
  } catch {}
}

export function canManageWorkspaceTeam(
  workspace: MasterWorkspace | null | undefined,
  actorEmail?: string | null
): boolean {
  if (!workspace || !actorEmail) return false;
  const norm = normalizeEmail(actorEmail);
  return workspace.ownerEmail === norm || isRootSuperAdmin(norm);
}

export async function fetchMasterWorkspacesFromCloud(): Promise<MasterWorkspace[]> {
  try {
    const snap = await getDocs(collection(db, 'master_workspaces'));
    const cloudList: MasterWorkspace[] = [];
    snap.forEach((docSnap) => {
      if (docSnap.exists()) {
        cloudList.push(normalizeWorkspace({ ...docSnap.data(), id: docSnap.id }));
      }
    });

    if (!cloudList.some((w) => w.id === PRIMARY_WORKSPACE_ID)) {
      cloudList.unshift(DEFAULT_PRIMARY_WORKSPACE);
      setDoc(
        doc(db, 'master_workspaces', PRIMARY_WORKSPACE_ID),
        sanitizeForFirestore(DEFAULT_PRIMARY_WORKSPACE),
        { merge: true }
      ).catch(() => {});
    }

    saveCachedMasterWorkspaces(cloudList);
    return cloudList;
  } catch (err) {
    console.warn('Could not fetch master workspaces from cloud:', err);
    return getCachedMasterWorkspaces();
  }
}

export function subscribeToMasterWorkspaces(
  onUpdate: (workspaces: MasterWorkspace[]) => void
): Unsubscribe {
  let unsubFirestore: (() => void) | null = null;
  let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const attach = () => {
    if (disposed || unsubFirestore) return;
    try {
      unsubFirestore = onSnapshot(
        collection(db, 'master_workspaces'),
        (snap) => {
          const list: MasterWorkspace[] = [];
          snap.forEach((d) => {
            if (d.exists()) {
              list.push(normalizeWorkspace({ ...d.data(), id: d.id }));
            }
          });
          if (!list.some((w) => w.id === PRIMARY_WORKSPACE_ID)) {
            list.unshift(DEFAULT_PRIMARY_WORKSPACE);
          }
          saveCachedMasterWorkspaces(list);
          onUpdate(list);
        },
        (err) => {
          console.warn('Master workspaces snapshot error:', err);
        }
      );
    } catch {
      unsubFirestore = null;
    }
  };

  const detach = () => {
    if (unsubFirestore) {
      try {
        unsubFirestore();
      } catch {}
      unsubFirestore = null;
    }
  };

  const handleVisibility = () => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') {
      if (hiddenTimer) clearTimeout(hiddenTimer);
      hiddenTimer = setTimeout(() => {
        hiddenTimer = null;
        if (document.visibilityState === 'hidden') detach();
      }, 30_000);
    } else {
      if (hiddenTimer) {
        clearTimeout(hiddenTimer);
        hiddenTimer = null;
      }
      attach();
    }
  };

  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
    attach();
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }

  return () => {
    disposed = true;
    if (hiddenTimer) clearTimeout(hiddenTimer);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility);
    }
    detach();
  };
}

async function persistWorkspace(ws: MasterWorkspace): Promise<MasterWorkspace> {
  const clean = normalizeWorkspace({ ...ws, updatedAt: new Date().toISOString() });
  const current = getCachedMasterWorkspaces();
  const next = current.some((w) => w.id === clean.id)
    ? current.map((w) => (w.id === clean.id ? clean : w))
    : [...current, clean];
  saveCachedMasterWorkspaces(next);
  try {
    await setDoc(doc(db, 'master_workspaces', clean.id), sanitizeForFirestore(clean), { merge: true });
    return clean;
  } catch (err) {
    // Roll back optimistic local cache if Firestore rejects the write
    saveCachedMasterWorkspaces(current);
    throw err;
  }
}

export async function addTeamAdminToWorkspace(params: {
  workspaceId: string;
  emailToAdd: string;
  actorEmail: string;
}): Promise<{ success: boolean; error?: string; workspace?: MasterWorkspace }> {
  const targetEmail = normalizeEmail(params.emailToAdd);
  if (!targetEmail || !targetEmail.includes('@')) {
    return { success: false, error: 'Please enter a valid email address.' };
  }

  const all = getCachedMasterWorkspaces();
  const ws = all.find((w) => w.id === params.workspaceId);
  if (!ws) return { success: false, error: 'Workspace not found.' };
  if (!canManageWorkspaceTeam(ws, params.actorEmail)) {
    return { success: false, error: 'Only the Master Owner can add team members to this account.' };
  }
  if (ws.ownerEmail === targetEmail) {
    return { success: false, error: 'This email is already the Master Owner of this workspace.' };
  }
  if (ws.teamAdminEmails.includes(targetEmail)) {
    return { success: false, error: 'This team member already has Master Console access.' };
  }

  const updated = await persistWorkspace({
    ...ws,
    teamAdminEmails: [...ws.teamAdminEmails, targetEmail],
  });
  return { success: true, workspace: updated };
}

export async function removeTeamAdminFromWorkspace(params: {
  workspaceId: string;
  emailToRemove: string;
  actorEmail: string;
}): Promise<{ success: boolean; error?: string; workspace?: MasterWorkspace }> {
  const targetEmail = normalizeEmail(params.emailToRemove);
  const all = getCachedMasterWorkspaces();
  const ws = all.find((w) => w.id === params.workspaceId);
  if (!ws) return { success: false, error: 'Workspace not found.' };
  if (!canManageWorkspaceTeam(ws, params.actorEmail)) {
    return { success: false, error: 'Only the Master Owner can remove team members.' };
  }
  if (ws.ownerEmail === targetEmail) {
    return { success: false, error: 'The Master Owner cannot be removed.' };
  }

  const updated = await persistWorkspace({
    ...ws,
    teamAdminEmails: ws.teamAdminEmails.filter((e) => e !== targetEmail),
  });
  return { success: true, workspace: updated };
}

export function isEmailAllowedForIosPwa(
  workspace: MasterWorkspace | null | undefined,
  email?: string | null
): boolean {
  if (!workspace || !workspace.allowIosPwa) return false;
  const norm = normalizeEmail(email);
  if (!norm) return false;
  const whitelist = workspace.iosAllowedStudentEmails || [];
  if (whitelist.length === 0) return true;
  return whitelist.includes(norm);
}

export async function updateWorkspaceIosPwaSettings(params: {
  workspaceId: string;
  allowIosPwa: boolean;
  actorEmail: string;
}): Promise<{ success: boolean; error?: string; workspace?: MasterWorkspace }> {
  const all = getCachedMasterWorkspaces();
  const ws = all.find((w) => w.id === params.workspaceId);
  if (!ws) return { success: false, error: 'Workspace not found.' };
  if (!canManageWorkspaceTeam(ws, params.actorEmail)) {
    return { success: false, error: 'Only the Master Owner can update iOS PWA access settings.' };
  }
  const updated = await persistWorkspace({
    ...ws,
    allowIosPwa: Boolean(params.allowIosPwa),
  });
  return { success: true, workspace: updated };
}

export async function addIosStudentToWorkspace(params: {
  workspaceId: string;
  emailToAdd: string;
  actorEmail: string;
}): Promise<{ success: boolean; error?: string; workspace?: MasterWorkspace }> {
  const targetEmail = normalizeEmail(params.emailToAdd);
  if (!targetEmail || !targetEmail.includes('@')) {
    return { success: false, error: 'Please enter a valid student email address.' };
  }
  const all = getCachedMasterWorkspaces();
  const ws = all.find((w) => w.id === params.workspaceId);
  if (!ws) return { success: false, error: 'Workspace not found.' };
  if (!canManageWorkspaceTeam(ws, params.actorEmail)) {
    return { success: false, error: 'Only the Master Owner can manage iOS student access.' };
  }
  const current = ws.iosAllowedStudentEmails || [];
  if (current.includes(targetEmail)) {
    return { success: false, error: 'This student email is already in the iOS PWA allowlist.' };
  }
  const updated = await persistWorkspace({
    ...ws,
    allowIosPwa: true,
    iosAllowedStudentEmails: [...current, targetEmail],
  });
  return { success: true, workspace: updated };
}

export async function removeIosStudentFromWorkspace(params: {
  workspaceId: string;
  emailToRemove: string;
  actorEmail: string;
}): Promise<{ success: boolean; error?: string; workspace?: MasterWorkspace }> {
  const targetEmail = normalizeEmail(params.emailToRemove);
  const all = getCachedMasterWorkspaces();
  const ws = all.find((w) => w.id === params.workspaceId);
  if (!ws) return { success: false, error: 'Workspace not found.' };
  if (!canManageWorkspaceTeam(ws, params.actorEmail)) {
    return { success: false, error: 'Only the Master Owner can manage iOS student access.' };
  }
  const updated = await persistWorkspace({
    ...ws,
    iosAllowedStudentEmails: (ws.iosAllowedStudentEmails || []).filter((e) => e !== targetEmail),
  });
  return { success: true, workspace: updated };
}

export async function createMasterWorkspace(params: {
  name: string;
  ownerEmail: string;
  actorEmail: string;
}): Promise<{ success: boolean; error?: string; workspace?: MasterWorkspace }> {
  if (!isRootSuperAdmin(params.actorEmail)) {
    return { success: false, error: 'Only Root Super-Admin can provision a new Institute Master account.' };
  }
  const cleanName = params.name.trim();
  const cleanOwner = normalizeEmail(params.ownerEmail);
  if (!cleanName) return { success: false, error: 'Institute / Workspace name is required.' };
  if (!cleanOwner || !cleanOwner.includes('@')) {
    return { success: false, error: 'Valid Owner email is required.' };
  }

  const newWs: MasterWorkspace = {
    id: `ws_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    ownerEmail: cleanOwner,
    teamAdminEmails: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const saved = await persistWorkspace(newWs);
  return { success: true, workspace: saved };
}

export async function deleteMasterWorkspace(params: {
  workspaceId: string;
  actorEmail: string;
}): Promise<{ success: boolean; error?: string }> {
  if (!isRootSuperAdmin(params.actorEmail)) {
    return { success: false, error: 'Only Root Super-Admin can delete a Master Workspace.' };
  }
  if (params.workspaceId === PRIMARY_WORKSPACE_ID) {
    return { success: false, error: 'Primary workspace cannot be deleted.' };
  }
  const current = getCachedMasterWorkspaces().filter((w) => w.id !== params.workspaceId);
  saveCachedMasterWorkspaces(current);
  await deleteDoc(doc(db, 'master_workspaces', params.workspaceId)).catch(() => {});
  return { success: true };
}

/**
 * Sync a test created/edited by a Workspace Owner or Team Admin into the workspace's
 * shared cloud tests collection (`master_workspaces/{workspaceId}/tests/{testId}`)
 * so all Team Admins in that same institute workspace automatically see it.
 */
export async function syncWorkspaceTestToCloud(workspaceId: string, test: any): Promise<void> {
  if (!workspaceId || !test?.id) return;
  try {
    const cleanTest = sanitizeForFirestore({
      ...test,
      workspaceId,
      updatedAt: test.updatedAt || new Date().toISOString(),
    });
    await setDoc(doc(db, 'master_workspaces', workspaceId, 'tests', test.id), cleanTest, { merge: true });
    try {
      const localKey = `elevate_ws_tests_${workspaceId}`;
      const existing = JSON.parse(localStorage.getItem(localKey) || '[]');
      const next = Array.isArray(existing)
        ? existing.filter((t: any) => t.id !== test.id).concat(cleanTest)
        : [cleanTest];
      localStorage.setItem(localKey, JSON.stringify(next));
    } catch {}
  } catch (err) {
    console.warn('Could not sync workspace test to cloud:', err);
  }
}

/**
 * Fetch all tests shared within the user's accessible Master Workspaces.
 * Returns [] for regular students so workspace draft tests never leak to non-members.
 */
export async function fetchWorkspaceTestsForUser(email?: string | null): Promise<any[]> {
  const accessible = getWorkspacesForUser(email);
  if (accessible.length === 0) return [];
  const allTestsMap = new Map<string, any>();

  for (const ws of accessible) {
    try {
      const snap = await getDocs(collection(db, 'master_workspaces', ws.id, 'tests'));
      const wsList: any[] = [];
      snap.forEach((d) => {
        if (d.exists()) {
          const t = { ...d.data(), id: d.id, workspaceId: ws.id };
          wsList.push(t);
          allTestsMap.set(t.id, t);
        }
      });
      try {
        localStorage.setItem(`elevate_ws_tests_${ws.id}`, JSON.stringify(wsList));
      } catch {}
    } catch {
      try {
        const cached = JSON.parse(localStorage.getItem(`elevate_ws_tests_${ws.id}`) || '[]');
        if (Array.isArray(cached)) {
          cached.forEach((t: any) => t?.id && allTestsMap.set(t.id, t));
        }
      } catch {}
    }
  }

  return Array.from(allTestsMap.values());
}

export const APP_INSTITUTE_PREF_KEY = 'elevate_active_app_institute_id';
export const APP_INSTITUTE_GUEST_PREF_KEY = 'elevate_app_institute_guest_mode';
export const APP_INSTITUTE_CHANGED_EVENT = 'elevate-app-institute-changed';

export function getUrlInstituteParam(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const val = params.get('institute') || params.get('ws');
    return val ? val.trim() : null;
  } catch {
    return null;
  }
}

export function getSelectedAppInstituteId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const fromUrl = getUrlInstituteParam();
    if (fromUrl) {
      localStorage.setItem(APP_INSTITUTE_PREF_KEY, fromUrl);
      return fromUrl;
    }
    const saved = localStorage.getItem(APP_INSTITUTE_PREF_KEY);
    return saved && saved.trim() ? saved.trim() : null;
  } catch {
    return null;
  }
}

export function setSelectedAppInstituteId(workspaceId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (workspaceId && workspaceId.trim()) {
      const clean = workspaceId.trim();
      localStorage.setItem(APP_INSTITUTE_PREF_KEY, clean);
      setPreferredWorkspaceId(clean);
    } else {
      localStorage.removeItem(APP_INSTITUTE_PREF_KEY);
      localStorage.removeItem(APP_INSTITUTE_GUEST_PREF_KEY);
    }
    window.dispatchEvent(new CustomEvent(APP_INSTITUTE_CHANGED_EVENT, { detail: { workspaceId: workspaceId || null } }));
  } catch {}
}

export function getAppInstituteGuestMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(APP_INSTITUTE_GUEST_PREF_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setAppInstituteGuestMode(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (enabled) {
      localStorage.setItem(APP_INSTITUTE_GUEST_PREF_KEY, 'true');
    } else {
      localStorage.removeItem(APP_INSTITUTE_GUEST_PREF_KEY);
    }
    window.dispatchEvent(new CustomEvent(APP_INSTITUTE_CHANGED_EVENT, { detail: { guestMode: enabled } }));
  } catch {}
}

export function getWorkspaceById(workspaceId?: string | null): MasterWorkspace | null {
  if (!workspaceId) return null;
  const all = getCachedMasterWorkspaces();
  return all.find((w) => w.id === workspaceId) || null;
}

export function canEmailUnlockInstituteWeb(email?: string | null, workspaceId?: string | null): boolean {
  const norm = normalizeEmail(email);
  if (!norm) return false;
  if (isRootSuperAdmin(norm)) return true;
  if (!workspaceId) return isMasterWorkspaceMember(norm);
  const ws = getWorkspaceById(workspaceId);
  if (!ws) return false;
  return ws.ownerEmail === norm || ws.teamAdminEmails.includes(norm);
}

export function getInstituteInviteLink(workspaceId: string): string {
  if (typeof window === 'undefined') return `/?institute=${encodeURIComponent(workspaceId)}`;
  return `${window.location.origin}/?institute=${encodeURIComponent(workspaceId)}`;
}

export function getActiveAppInstituteIdOrPrimary(): string {
  if ((APP_BRAND.isLockedApk || APP_BRAND.isLockedPwa) && APP_BRAND.instituteId) {
    return APP_BRAND.instituteId;
  }
  return getSelectedAppInstituteId() || PRIMARY_WORKSPACE_ID;
}

export function belongsToInstitute(
  record: { workspaceId?: string | null } | null | undefined,
  instituteId?: string | null
): boolean {
  const target = instituteId || PRIMARY_WORKSPACE_ID;
  const owner = record?.workspaceId || PRIMARY_WORKSPACE_ID;
  return owner === target;
}

/**
 * Migrates all legacy Sanju batches, published catalog tests, and announcements
 * (documents missing workspaceId) into Sanju's Primary Workspace (ws_primary).
 */
export async function migrateLegacyDataToPrimaryWorkspace(
  actorEmail?: string | null
): Promise<{ batchesMigrated: number; testsMigrated: number; announcementsMigrated: number }> {
  if (actorEmail && !isRootSuperAdmin(actorEmail)) {
    return { batchesMigrated: 0, testsMigrated: 0, announcementsMigrated: 0 };
  }

  let batchesMigrated = 0;
  let testsMigrated = 0;
  let announcementsMigrated = 0;
  const primaryOwner = DEFAULT_PRIMARY_WORKSPACE.ownerEmail;
  const nowIso = new Date().toISOString();

  // 1. Ensure ws_primary workspace doc exists
  await setDoc(
    doc(db, 'master_workspaces', PRIMARY_WORKSPACE_ID),
    sanitizeForFirestore({ ...DEFAULT_PRIMARY_WORKSPACE, updatedAt: nowIso }),
    { merge: true }
  );

  // 2. Migrate legacy batches missing workspaceId -> ws_primary
  const batchesSnap = await getDocs(collection(db, 'batches'));
  for (const bDoc of batchesSnap.docs) {
    const data = bDoc.data() || {};
    if (!data.workspaceId) {
      await setDoc(
        doc(db, 'batches', bDoc.id),
        sanitizeForFirestore({
          workspaceId: PRIMARY_WORKSPACE_ID,
          ownerEmail: data.ownerEmail || primaryOwner,
          updatedAt: nowIso,
        }),
        { merge: true }
      );
      batchesMigrated++;
    }
  }

  // 3. Migrate legacy published catalog tests (Part 1 & Part 2) -> ws_primary
  for (const partId of ['published_tests', 'published_tests_part_2']) {
    const catRef = doc(db, 'test_leaderboards', 'MASTER_CATALOG', 'summary', partId);
    const catSnap = await getDoc(catRef);
    if (!catSnap.exists()) continue;
    const catData = catSnap.data() || {};
    const testsMap = { ...(catData.tests || {}) };
    let changed = false;

    for (const [tid, tMeta] of Object.entries<any>(testsMap)) {
      if (tMeta && !tMeta.workspaceId) {
        const updatedMeta = { ...tMeta, workspaceId: PRIMARY_WORKSPACE_ID, ownerEmail: tMeta.ownerEmail || primaryOwner };
        testsMap[tid] = updatedMeta;
        changed = true;
        testsMigrated++;
        await setDoc(
          doc(db, 'master_workspaces', PRIMARY_WORKSPACE_ID, 'tests', tid),
          sanitizeForFirestore(updatedMeta),
          { merge: true }
        ).catch(() => {});
      }
    }

    if (changed) {
      await setDoc(catRef, sanitizeForFirestore({ tests: testsMap, updatedAt: nowIso }), { merge: true });
    }
  }

  // 4. Migrate legacy announcements missing workspaceId -> ws_primary
  const annRef = doc(db, 'master_catalog', 'lms_announcements');
  const annSnap = await getDoc(annRef);
  if (annSnap.exists()) {
    const rawList = Array.isArray(annSnap.data()?.list) ? annSnap.data()!.list : [];
    let changed = false;
    const nextList = rawList.map((ann: any) => {
      if (ann && !ann.workspaceId) {
        changed = true;
        announcementsMigrated++;
        return { ...ann, workspaceId: PRIMARY_WORKSPACE_ID };
      }
      return ann;
    });
    if (changed) {
      await setDoc(annRef, sanitizeForFirestore({ list: nextList, updatedAt: nowIso }), { merge: true });
    }
  }

  return { batchesMigrated, testsMigrated, announcementsMigrated };
}


