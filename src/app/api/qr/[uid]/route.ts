import QRCode from "qrcode";
import { connection, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { handle } from "@/lib/http";

/** SVG QR code pointing at the public passport page for one battery. */
export const GET = handle(async (req: NextRequest, ctx: RouteContext<"/api/qr/[uid]">) => {
  await connection();
  const { uid } = await ctx.params;
  if (!/^PR-[A-Z0-9_-]{6,20}$/i.test(uid)) return new Response("bad uid", { status: 400 });
  const base = env().NEXT_PUBLIC_APP_URL.startsWith("http://localhost") ? new URL(req.url).origin : env().NEXT_PUBLIC_APP_URL;
  const svg = await QRCode.toString(`${base}/p/${uid}`, { type: "svg", errorCorrectionLevel: "M", margin: 1 });
  return new Response(svg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } });
});
