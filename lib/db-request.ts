import { AsyncLocalStorage } from "node:async_hooks";
import type { PrismaClient } from "@prisma/client";

export type DatabaseRequestContext = {
  prisma: PrismaClient | null;
  assets?: { fetch(input: Request | string): Promise<Response> };
  waitUntil?: (promise: Promise<unknown>) => void;
};

export const databaseRequest = new AsyncLocalStorage<DatabaseRequestContext>();

export function withDatabaseRequest(
  handler: () => Promise<Response>,
  assets?: DatabaseRequestContext["assets"],
  waitUntil?: DatabaseRequestContext["waitUntil"]
) {
  const context: DatabaseRequestContext = { prisma: null, assets, waitUntil };
  return databaseRequest.run(context, async () => {
    // A streamed render can still issue queries after handler() returns.
    let closing: Promise<void> | undefined;
    const close = () => closing ??= context.prisma?.$disconnect() ?? Promise.resolve();

    try {
      const response = await handler();
      if (!response.body) {
        await close();
        return response;
      }
      const reader = response.body.getReader();
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            // The consumer may pull from outside the original async context.
            const result = await databaseRequest.run(context, () => reader.read());
            if (result.done) {
              await close();
              controller.close();
            } else {
              controller.enqueue(result.value);
            }
          } catch (error) {
            await close();
            controller.error(error);
          }
        },
        async cancel(reason) {
          try {
            await databaseRequest.run(context, () => reader.cancel(reason));
          } finally {
            await close();
          }
        }
      });
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers
      });
    } catch (error) {
      await close();
      throw error;
    }
  });
}
