import { asc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { users } from './schema.ts';

export class OwnerAccessDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OwnerAccessDeniedError';
  }
}

const OWNER_CLAIM_LOCK_KEY = 8412026;

/**
 * Enforces single-owner access policy atomically:
 * - Acquires a transaction-scoped PostgreSQL advisory lock to prevent concurrent first-login races.
 * - If no user exists yet in PostgreSQL, registers the authenticated user as the sole owner.
 * - If an owner already exists, only that UID is authorized; all other accounts receive HTTP 403.
 */
export async function verifyAndSyncOwner(
  uid: string,
  email: string,
  displayName?: string | null
) {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${OWNER_CLAIM_LOCK_KEY})`);

      const existingUsers = await tx
        .select()
        .from(users)
        .orderBy(asc(users.id))
        .limit(2);

      if (existingUsers.length > 0) {
        const owner = existingUsers[0];
        if (owner.uid !== uid) {
          throw new OwnerAccessDeniedError(
            'Acesso restrito: este ambiente AVA Control pertence a um único usuário proprietário.'
          );
        }

        const [updated] = await tx
          .update(users)
          .set({
            email,
            displayName: displayName || owner.displayName,
          })
          .where(eq(users.uid, uid))
          .returning();
        return updated;
      }

      const [created] = await tx
        .insert(users)
        .values({
          uid,
          email,
          displayName: displayName || email.split('@')[0],
          role: 'owner',
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email,
            displayName: displayName || email.split('@')[0],
          },
        })
        .returning();

      return created;
    });
  } catch (error) {
    if (error instanceof OwnerAccessDeniedError) {
      throw error;
    }
    console.error('Database owner verification failed:', error);
    throw new Error('Falha ao verificar credenciais do proprietário no banco de dados.', {
      cause: error,
    });
  }
}
