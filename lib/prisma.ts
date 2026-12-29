import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "@prisma/client";

import { databaseRequest } from "@/lib/db-request";

const globalForPrisma = globalThis as typeof globalThis & { prisma?: PrismaClient };

function createPrismaClient() {
  return new PrismaClient({
    adapter: new PrismaNeon({ connectionString: process.env.DATABASE_URL }),
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    transactionOptions: {
      // Reduce transient quota transaction failures during short DB/pool stalls.
      maxWait: 10_000,
      timeout: 15_000
    }
  });
}

function getPrismaClient() {
  const request = databaseRequest.getStore();
  if (request) return request.prisma ??= createPrismaClient();
  return globalForPrisma.prisma ??= createPrismaClient();
}

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const client = getPrismaClient();
    const value = Reflect.get(client, property, client);
    return typeof value === "function" ? value.bind(client) : value;
  }
});
