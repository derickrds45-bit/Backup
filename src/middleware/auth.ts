import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { OwnerAccessDeniedError, verifyAndSyncOwner } from '../db/users.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  ownerRecord?: {
    id: number;
    uid: string;
    email: string;
    displayName: string | null;
    role: string;
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Não autorizado: token ausente.' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ error: 'Não autorizado: token vazio.' });
  }
  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    const email = decodedToken.email || `${decodedToken.uid}@ava.local`;
    const owner = await verifyAndSyncOwner(
      decodedToken.uid,
      email,
      decodedToken.name || null
    );
    req.user = decodedToken;
    req.ownerRecord = owner;
    next();
  } catch (error) {
    if (error instanceof OwnerAccessDeniedError) {
      return res.status(403).json({ error: error.message });
    }
    console.error('Error verifying Firebase ID token:', error);
    return res.status(401).json({ error: 'Sessão inválida ou expirada. Faça login novamente.' });
  }
};
