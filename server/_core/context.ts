import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { sdk } from "./sdk";
import { corporateContextFor } from "./corporate/context";
import type { CorporateCapability } from "../internalTenants/capabilities";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  /** Capacidades corporativas firmadas de la sesión (solo si el usuario entró desde Mi Big Elephant); `null`/ausente → sin restricción corporativa. */
  corporate?: { caps: ReadonlySet<CorporateCapability>; verified?: boolean } | null;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;

  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (error) {
    // Authentication is optional for public procedures.
    user = null;
  }

  const corporate = await corporateContextFor(opts.req, user);

  return {
    req: opts.req,
    res: opts.res,
    user,
    corporate,
  };
}
