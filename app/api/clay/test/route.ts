// app/api/clay/test/route.ts
// Tests the Clay API connection using workspace credentials

export async function POST(req: Request) {
  try {
    const { workspaceId, tableId, apiKey } = await req.json();

    if (!apiKey) {
      return Response.json({ ok: false, message: "API key is required." }, { status: 400 });
    }

    // Clay API — list tables to verify connection
    const res = await fetch("https://api.clay.com/v1/tables", {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
    });

    if (!res.ok) {
      const errorText = await res.text();
      return Response.json({
        ok: false,
        message: `Clay API returned ${res.status}: ${errorText.slice(0, 200)}`,
      });
    }

    const data = await res.json();
    const tables = data?.tables || data?.data || [];

    return Response.json({
      ok: true,
      message: `Connected to Clay. ${Array.isArray(tables) ? tables.length + " tables found." : "Connection verified."}`,
      workspace: workspaceId,
      tableId: tableId,
    });
  } catch (error: any) {
    return Response.json({
      ok: false,
      message: `Connection failed: ${error?.message?.slice(0, 200) || "Unknown error"}`,
    });
  }
}

