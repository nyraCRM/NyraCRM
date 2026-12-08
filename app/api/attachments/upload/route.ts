/* Vercel Blob client-upload token endpoint (components/deals/AttachmentsCard.tsx calls
   @vercel/blob/client's upload() with handleUploadUrl pointing here). The file itself goes
   straight from the browser to Blob storage — never through this server — so a large PDF doesn't
   run into a Server Action's request body limit. This route only authorizes the upload (checks
   the caller is signed in with write access) and hands back a short-lived, content-restricted
   token; the actual attachments-table row is written afterwards by a normal server action
   (createOpportunityAttachment) once the client has the resulting blob URL, not from
   onUploadCompleted below — that callback only fires from a publicly-reachable deployment
   (Vercel calling back in), never from localhost, so relying on it would mean uploads silently
   don't get recorded in local dev. */
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { canWrite } from "@/lib/auth/rbac";

export const runtime = "nodejs";

const ALLOWED_CONTENT_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  "text/csv",
];
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export async function POST(request: Request): Promise<NextResponse> {
  const body = (await request.json()) as HandleUploadBody;
  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async () => {
        const u = await getCurrentUser().catch(() => null);
        if (!u) throw new Error("Not signed in.");
        if (!canWrite(u.role)) throw new Error("Read-only users cannot upload attachments.");
        return {
          allowedContentTypes: ALLOWED_CONTENT_TYPES,
          maximumSizeInBytes: MAX_UPLOAD_BYTES,
          addRandomSuffix: true,
        };
      },
      onUploadCompleted: async () => {
        // Intentionally a no-op — see file header. The attachments row is created by
        // createOpportunityAttachment right after the client's upload() call resolves.
      },
    });
    return NextResponse.json(jsonResponse);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Upload failed." }, { status: 400 });
  }
}
