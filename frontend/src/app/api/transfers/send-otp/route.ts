import { getDjangoSessionToken } from "@/server/auth/session";
import { handler, HttpError, requireUser } from "@/server/http";
import { getSharpToolzApiBases } from "@/server/sharptoolz-api";

export const POST = handler(async (request) => {
  await requireUser();
  const djangoToken = await getDjangoSessionToken();
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  let lastDetail = "Unable to send transfer OTP right now. Please try again.";
  for (const apiBase of getSharpToolzApiBases()) {
    try {
      const res = await fetch(`${apiBase}/fernway/client/transfers/send-otp/`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(djangoToken ? { "X-Fernway-Token": djangoToken } : {}),
        },
        body: JSON.stringify({
          transfer_type: body.transferType || "wire",
          recipient_name: body.recipientName || "",
          bank_name: body.bankName || "",
          account_number: body.accountNumber || "",
          routing_number: body.routingNumber || "",
          swift_bic: body.swiftBic || "",
          iban: body.iban || "",
          amount_cents: typeof body.amount === "number" ? body.amount : 0,
          memo: body.memo || "",
        }),
        cache: "no-store",
      });

      const payload = (await res.json().catch(() => ({}))) as {
        sent?: boolean;
        masked_email?: string;
        detail?: string;
      };
      if (res.ok) {
        return payload;
      }
      if (res.status >= 400 && res.status < 500) {
        throw new HttpError(res.status, payload.detail || lastDetail);
      }
      if (payload.detail) lastDetail = payload.detail;
    } catch (error) {
      if (error instanceof HttpError) throw error;
    }
  }

  throw new HttpError(503, lastDetail);
});
