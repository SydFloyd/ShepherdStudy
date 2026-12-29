import nextAuth from "next-auth";
import credentials from "next-auth/providers/credentials";

// NextAuth v4 ships CommonJS. Native ESM (including the Worker build) sees
// module.exports, while Next's bundler unwraps its default export for us.
function unwrap<T extends object>(entry: T | { default: T }): T {
  return "default" in entry ? entry.default : entry;
}

export const NextAuth = unwrap(nextAuth);
export const CredentialsProvider = unwrap(credentials);
