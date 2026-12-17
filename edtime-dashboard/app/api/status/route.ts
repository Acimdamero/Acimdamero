import { requireIdentity } from "../../../cursor/identity";
import { loadEdtimeSnapshot } from "../../../lib/edtime";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;

  const snapshot = await loadEdtimeSnapshot();
  return Response.json(
    {
      viewer: {
        email: identity.email,
        name: identity.name,
        kind: identity.kind,
      },
      ...snapshot,
    },
    {
      headers: {
        "cache-control": "private, no-store",
      },
    },
  );
}
