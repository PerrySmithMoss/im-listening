export const sharePath = "/?share=1";

// Keep the allowlist in sync with localReturnPath in the Google API.
export function authReturnHref(value: unknown) {
  if (value === sharePath) return sharePath;
  if (value === "/account/sign-in") return "/account/sign-in";
  if (typeof value === "string" && /^\/post\/[1-9][0-9]{0,9}$/.test(value)) {
    const id = Number(value.slice("/post/".length));
    if (id <= 2147483647) return { pathname: "/post/[id]", query: { id } };
  }
  return "/";
}

export function returnPath(value: unknown): string {
  const target = authReturnHref(value);
  return typeof target === "string" ? target : `/post/${target.query.id}`;
}

export function authHref(pathname: "/login" | "/sign-up", next: unknown) {
  const target = returnPath(next);
  return target === "/" ? { pathname } : { pathname, query: { next: target } };
}
