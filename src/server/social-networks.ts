import { cache } from "react";
import { socialNetworksSchema } from "@/lib/validation";
import { db } from "./db";

export const getSocialNetworks = cache(async () => {
  const { rows } = await db().query(
    "SELECT networks, version FROM social_network_settings WHERE singleton",
  );
  if (!rows.length)
    throw new Error("Run npm run db:migrate before starting the website.");
  return {
    networks: socialNetworksSchema.parse(rows[0].networks),
    version: rows[0].version as number,
  };
});
