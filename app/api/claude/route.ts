// The legacy completion route had no workspace identity and no in-app callers.
export function POST() {
  return Response.json({ error: "This endpoint has been retired." }, { status: 410 });
}
