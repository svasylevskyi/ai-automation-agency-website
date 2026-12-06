import { socialNetworksUpdateSchema } from "@/lib/validation";
import { db } from "@/server/db";
import { apiError, HttpError, json, readJson, requireApiOwner, sameOrigin } from "@/server/http";

export async function PUT(request: Request) {
  try {
    sameOrigin(request);
    await requireApiOwner(request);
    const { networks, version } = socialNetworksUpdateSchema.parse(await readJson(request));
    const { rows } = await db().query(
      `UPDATE social_network_settings SET networks=$1, version=version+1
       WHERE singleton AND version=$2 RETURNING version`,
      [JSON.stringify(networks), version],
    );
    if (!rows.length)
      throw new HttpError(409, "Social networks changed in another window. Reload before saving.");
    return json({ networks, version: rows[0].version });
  } catch (error) {
    return apiError(error);
  }
}
