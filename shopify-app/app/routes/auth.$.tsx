import type { LoaderFunctionArgs } from "react-router";
import { requireAdmin } from "../shopify.server";
export async function loader({ request }: LoaderFunctionArgs) {
  await requireAdmin(request);
  return null;
}
