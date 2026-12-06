import type { VerifiedFirebaseUser } from "./auth";

let firestoreApiOrigin = "https://firestore.googleapis.com";

export function setFirestoreEmulatorOrigin(origin?: string): void {
  const clean = String(origin || "").trim().replace(/\/+$/, "");
  firestoreApiOrigin = clean || "https://firestore.googleapis.com";
}

interface FirestoreValue {
  stringValue?: string;
  arrayValue?: { values?: FirestoreValue[] };
}

interface FirestoreWorkspaceDoc {
  fields?: {
    ownerEmail?: FirestoreValue;
    teamAdminEmails?: FirestoreValue;
  };
}

/**
 * Verifies whether an authenticated user is a global super-admin or an owner/team-admin
 * of the target workspace. Checks D1 workspace_admins cache first (if bound) and falls
 * back to verifying master_workspaces/{workspaceId} directly via Firestore REST using
 * the user's own verified Firebase ID token.
 */
export async function isAuthorizedWorkspaceAdmin(options: {
  user: VerifiedFirebaseUser;
  role: "admin" | "student";
  token: string;
  projectId: string;
  workspaceId?: string | null;
  db?: D1Database;
}): Promise<boolean> {
  if (options.role === "admin") return true;
  if (!options.user.email || !options.user.emailVerified) return false;

  const normalizedEmail = options.user.email.trim().toLowerCase();
  const cleanWorkspaceId = String(options.workspaceId || "").trim();

  // Check D1 workspace_admins first when available
  if (options.db) {
    try {
      if (cleanWorkspaceId) {
        const hit = await options.db
          .prepare(
            "SELECT 1 AS ok FROM workspace_admins WHERE workspace_id = ? AND email = ? LIMIT 1"
          )
          .bind(cleanWorkspaceId, normalizedEmail)
          .first<{ ok: number }>();
        if (hit?.ok === 1) return true;
      } else {
        const hit = await options.db
          .prepare("SELECT 1 AS ok FROM workspace_admins WHERE email = ? LIMIT 1")
          .bind(normalizedEmail)
          .first<{ ok: number }>();
        if (hit?.ok === 1) return true;
      }
    } catch {
      // D1 table might not be migrated yet; continue to Firestore fallback
    }
  }

  if (!cleanWorkspaceId || !options.token) return false;

  try {
    const res = await fetch(
      `${firestoreApiOrigin}/v1/projects/${encodeURIComponent(
        options.projectId
      )}/databases/(default)/documents/master_workspaces/${encodeURIComponent(cleanWorkspaceId)}`,
      {
        headers: {
          Authorization: `Bearer ${options.token}`,
        },
      }
    );
    if (!res.ok) return false;

    const doc = (await res.json()) as FirestoreWorkspaceDoc;
    const ownerEmail = String(doc.fields?.ownerEmail?.stringValue || "")
      .trim()
      .toLowerCase();
    const teamEmails = (doc.fields?.teamAdminEmails?.arrayValue?.values || [])
      .map((v) => String(v.stringValue || "").trim().toLowerCase())
      .filter(Boolean);

    const matched = ownerEmail === normalizedEmail || teamEmails.includes(normalizedEmail);
    if (matched && options.db) {
      // Cache all workspace admins into D1 for sub-millisecond subsequent checks
      try {
        const allAdmins = Array.from(new Set([ownerEmail, ...teamEmails].filter(Boolean)));
        const nowIso = new Date().toISOString();
        const stmts = allAdmins.map((email) =>
          options.db!.prepare(
            `INSERT INTO workspace_admins (workspace_id, email, role, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(workspace_id, email) DO UPDATE SET role = excluded.role, updated_at = excluded.updated_at`
          ).bind(cleanWorkspaceId, email, email === ownerEmail ? "owner" : "team_admin", nowIso)
        );
        if (stmts.length > 0) {
          await options.db.batch(stmts);
        }
      } catch {}
    }
    return matched;
  } catch {
    return false;
  }
}
