import jwt from "jsonwebtoken";

const SECRET = process.env.SESSION_SECRET ?? "shaiks-royal-seafoods-secret";

export interface JwtPayload {
  userId: number;
  role: "customer" | "admin" | "executive";
  phone?: string;
}

export function signToken(payload: JwtPayload): string {
  // Sessions are intentionally persistent. The browser keeps this token in
  // localStorage and removes it only when the user confirms logout.
  return jwt.sign(payload, SECRET);
}

export function verifyToken(token: string): JwtPayload | null {
  try {
    return jwt.verify(token, SECRET) as JwtPayload;
  } catch {
    return null;
  }
}
