import assert from "node:assert/strict";
import { test } from "node:test";
import { authHref, authReturnHref, returnPath, sharePath } from "../lib/returnPath.ts";

test("auth returns use fixed routes or a bounded numeric post ID", () => {
  for (const path of [sharePath, "/account/sign-in"]) {
    assert.equal(authReturnHref(path), path);
    assert.equal(returnPath(path), path);
  }

  for (const id of [1, 42, 2147483647]) {
    const path = `/post/${id}`;
    assert.deepEqual(authReturnHref(path), { pathname: "/post/[id]", query: { id } });
    assert.equal(returnPath(path), path);
    assert.deepEqual(authHref("/sign-up", path), { pathname: "/sign-up", query: { next: path } });
  }
});

test("unsupported and ambiguous return destinations fall back to home", () => {
  const unsupported = [
    undefined, ["/post/42"], "https://example.test/post/42", "/settings",
    "/?share=2", "/post/0", "/post/042", "/post/2147483648", "/post/42?sort=new", "/post/42\n",
  ];
  for (const destination of unsupported) {
    assert.equal(authReturnHref(destination), "/");
    assert.equal(returnPath(destination), "/");
    assert.deepEqual(authHref("/login", destination), { pathname: "/login" });
  }
});
