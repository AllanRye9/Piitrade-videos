import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

import { jwtSecret } from './secrets';

const TOKEN_TTL = '7d';

/** The token only identifies the admin; role/permissions/disabled are always
 *  re-read from the database (see middleware/requireAdmin.ts) so changes take
 *  effect immediately instead of when the token expires. */
export interface AdminTokenPayload {
  sub: string; // admin user id
  email: string;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signAdminToken(payload: AdminTokenPayload): string {
  return jwt.sign(payload, jwtSecret(), { expiresIn: TOKEN_TTL });
}

export function verifyAdminToken(token: string): AdminTokenPayload {
  return jwt.verify(token, jwtSecret(), { algorithms: ['HS256'] }) as AdminTokenPayload;
}
