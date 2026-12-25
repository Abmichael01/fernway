import { NextResponse } from "next/server";
import { getDjangoSessionToken } from "@/server/auth/session";
import { fetchSharpToolzApi } from "@/server/sharptoolz-api";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const token = await getDjangoSessionToken();
  if (!token) {
    return NextResponse.json({ detail: "Sign in to reply." }, { status: 401 });
  }
  const { id } = await context.params;
  const payload = await request.json().catch(() => ({}));

  try {
    const res = await fetchSharpToolzApi(`/fernway/client/support/${encodeURIComponent(id)}/replies/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Fernway-Token": token,
      },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    return NextResponse.json(body, { status: res.status });
  } catch {
    return NextResponse.json({ detail: "Support service is temporarily unavailable." }, { status: 503 });
  }
}
