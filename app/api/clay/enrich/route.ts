// app/api/clay/enrich/route.ts
// Pulls company + contact data from a Clay table for enrichment

export async function POST(req: Request) {
  try {
    const { apiKey, tableId, company, domain } = await req.json();

    if (!apiKey || !tableId) {
      return Response.json({ ok: false, message: "API key and table ID are required." }, { status: 400 });
    }

    // Step 1: Search the Clay table for the company
    const searchRes = await fetch(`https://api.clay.com/v1/tables/${encodeURIComponent(tableId)}/rows`, {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
    });

    if (!searchRes.ok) {
      const errorText = await searchRes.text();
      return Response.json({
        ok: false,
        message: `Clay API returned ${searchRes.status}: ${errorText.slice(0, 200)}`,
      });
    }

    const tableData = await searchRes.json();
    const rows = tableData?.rows || tableData?.data || [];

    // Step 2: Find matching rows by company name or domain
    const companyLower = (company || "").toLowerCase();
    const domainLower = (domain || "").toLowerCase();

    const matches = rows.filter((row: any) => {
      const rowData = row?.data || row || {};
      const rowCompany = (rowData["Company name"] || rowData["company"] || rowData["Company"] || "").toLowerCase();
      const rowDomain = (rowData["domain"] || rowData["Domain"] || rowData["website"] || "").toLowerCase();

      return (companyLower && rowCompany.includes(companyLower)) ||
             (domainLower && rowDomain.includes(domainLower));
    });

    if (matches.length === 0) {
      return Response.json({
        ok: true,
        found: false,
        message: `No matching rows found for "${company || domain}" in Clay table.`,
        data: null,
      });
    }

    // Step 3: Extract company and contact data from matched rows
    const matchedRows = matches.map((row: any) => {
      const d = row?.data || row || {};
      return {
        company: d["Company name"] || d["company"] || d["Company"] || "",
        domain: d["domain"] || d["Domain"] || d["website"] || "",
        sector: d["Sector"] || d["sector"] || d["Industry"] || "",
        employees: d["Employee Size (Est.)"] || d["employees"] || d["Employees"] || "",
        hq: d["HQ"] || d["hq"] || d["Location"] || d["location"] || "",
        contactName: d["Contact Name"] || d["contact_name"] || d["Full Name"] || "",
        contactRole: d["Role (COO/Head Ops/etc)"] || d["role"] || d["Title"] || "",
        contactEmail: d["Email"] || d["email"] || "",
        contactPhone: d["Phone"] || d["phone"] || "",
        contactLinkedin: d["LinkedIn"] || d["linkedin"] || "",
        score: d["Score (Total)"] || d["score"] || "",
        notes: d["Notes"] || d["notes"] || "",
        priority: d["Priority (High/Med/Low)"] || d["priority"] || "",
        digitalMaturity: d["Digital Maturity (1-5)"] || "",
        growthSignals: d["Growth Signals (Hiring/Funding)"] || "",
        innovationLikelihood: d["Innovation Likelihood (1-5)"] || "",
        sourceUrl: d["Source URL"] || "",
      };
    });

    return Response.json({
      ok: true,
      found: true,
      message: `Found ${matchedRows.length} matching row(s) for "${company || domain}".`,
      data: matchedRows,
      totalRowsInTable: rows.length,
    });
  } catch (error: any) {
    return Response.json({
      ok: false,
      message: `Enrichment failed: ${error?.message?.slice(0, 200) || "Unknown error"}`,
    });
  }
}

