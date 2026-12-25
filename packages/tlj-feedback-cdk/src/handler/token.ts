/**
 * Reads the reporter's email address out of a bearer token.
 *
 * THIS DOES NOT AUTHENTICATE ANYONE. The token's signature is not checked, so
 * anyone can send a token with any address in it. The result is a hint to
 * print in the email, labelled as unverified. Never use it for access control.
 */
import { LIMITS, singleLine } from "./message";

/** Longer than any real token. Anything over this isn't worth decoding. */
const TOKEN_LIMIT = 16_384;

/**
 * The `email` claim of the JWT in the `Authorization` header, or undefined if
 * there isn't a usable one. Never throws, because a bad token mustn't cost us
 * the feedback, and never logs, because the token may be a live credential.
 */
export function unverifiedTokenEmail(
  headers: Record<string, string | undefined> | undefined,
): string | undefined {
  const authorization = Object.entries(headers ?? {}).find(
    ([name]) => name.toLowerCase() === "authorization",
  )?.[1];
  if (!authorization || authorization.length > TOKEN_LIMIT) return undefined;

  const token = /^Bearer +(\S+)$/i.exec(authorization)?.[1];
  const parts = token?.split(".") ?? [];
  if (parts.length !== 3) return undefined;

  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf-8"));
  } catch {
    return undefined;
  }
  if (typeof claims !== "object" || claims === null) return undefined;

  const { email } = claims as { email?: unknown };
  if (typeof email !== "string" || email.length > LIMITS.email) {
    return undefined;
  }
  return singleLine(email) || undefined;
}
