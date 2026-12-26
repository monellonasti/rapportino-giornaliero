import { redirect, type LoaderFunctionArgs } from "react-router";
export function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  return redirect(
    url.searchParams.has("shop") ? `/app${url.search}` : "/auth/login",
  );
}
