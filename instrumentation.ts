import type { Instrumentation } from "next";

import { captureServerException } from "@/lib/sentry";

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  captureServerException(error, { method: request.method, route: context.routePath });
};
