"use client";

import { useState } from "react";
import { ArrowRight, Landmark, Loader2, Lock, Mail, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { sendTransferOtpEmail } from "@/api/transfers";
import { Money } from "@/components/shared/money";
import {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalDescription,
  ResponsiveModalFooter,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
} from "@/components/shared/responsive-modal";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@/components/ui/input-otp";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { siteConfig } from "@/config/site";
import { useAccounts } from "@/hooks/accounts/useAccounts";
import { useSendTransfer } from "@/hooks/transfers/useSendTransfer";
import { parseMajorAmount } from "@/lib/money";
import type { Transaction } from "@/types/banking";
import { PinBoxesInput } from "./pin-boxes-input";

const QUICK_AMOUNTS = [
  { label: "$100", value: "100" },
  { label: "$500", value: "500" },
  { label: "$1,000", value: "1000" },
  { label: "$5,000", value: "5000" },
];

interface PreparedTransfer {
  transferType: "local" | "wire";
  recipientName: string;
  bankName: string;
  accountNumber: string;
  routingNumber: string;
  swiftBic: string;
  iban: string;
  amount: number;
  memo: string;
  pin: string;
}

export function SendMoneyForm({ onSent }: { onSent: (transaction: Transaction) => void }) {
  const { data: accounts, isPending: accountsPending } = useAccounts();
  const sendMutation = useSendTransfer();

  const [transferType, setTransferType] = useState<"local" | "wire">("local");
  const [recipientName, setRecipientName] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [routingNumber, setRoutingNumber] = useState("");
  const [swiftBic, setSwiftBic] = useState("");
  const [iban, setIban] = useState("");
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [pin, setPin] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const [pendingOtpTransfer, setPendingOtpTransfer] = useState<PreparedTransfer | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [otpError, setOtpError] = useState<string | null>(null);
  const [isEmailingOtp, setIsEmailingOtp] = useState(false);

  const primaryAccount = accounts?.[0];
  const availableBalance = primaryAccount?.balance ?? 0;

  const handlePrepareTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const name = recipientName.trim();
    const bank = bankName.trim();
    const accNo = accountNumber.trim();
    const routing = routingNumber.trim();
    const swift = swiftBic.trim().toUpperCase();
    const cleanIban = iban.trim().toUpperCase().replace(/\s+/g, "");
    const amountCents = parseMajorAmount(amount);

    if (name.length < 2) {
      setFormError("Enter the recipient's full name.");
      return;
    }

    if (transferType === "local") {
      if (accNo.length < 4) {
        setFormError("Enter the recipient account number.");
        return;
      }
    } else {
      if (bank.length < 2) {
        setFormError("Enter the recipient's bank name.");
        return;
      }
      const hasUsCa = accNo.length >= 4 && routing.length >= 4;
      const hasEurope = swift.length >= 4 && cleanIban.length >= 6;
      if (!hasUsCa && !hasEurope) {
        setFormError(
          "Enter US/Canada details (Routing + Account Number) or European details (SWIFT/BIC + IBAN).",
        );
        return;
      }
    }

    if (!amountCents || amountCents < 100) {
      setFormError("Enter an amount of at least $1.00.");
      return;
    }
    if (amountCents > availableBalance) {
      setFormError("That amount is higher than your available account balance.");
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setFormError("Enter your 4-digit transaction PIN.");
      return;
    }

    setOtpCode("");
    setOtpError(null);
    setPendingOtpTransfer({
      transferType,
      recipientName: name,
      bankName: transferType === "local" ? "Local Bank Transfer" : bank,
      accountNumber: accNo,
      routingNumber: routing,
      swiftBic: swift,
      iban: cleanIban,
      amount: amountCents,
      memo: memo.trim(),
      pin,
    });
  };

  const handleEmailOtp = async () => {
    if (!pendingOtpTransfer || isEmailingOtp) return;
    setIsEmailingOtp(true);
    setOtpError(null);
    try {
      const res = await sendTransferOtpEmail({
        transferType: pendingOtpTransfer.transferType,
        recipientName: pendingOtpTransfer.recipientName,
        bankName: pendingOtpTransfer.bankName,
        accountNumber: pendingOtpTransfer.accountNumber,
        routingNumber: pendingOtpTransfer.routingNumber,
        swiftBic: pendingOtpTransfer.swiftBic,
        iban: pendingOtpTransfer.iban,
        amount: pendingOtpTransfer.amount,
        memo: pendingOtpTransfer.memo,
      });
      toast.success(`Transfer OTP sent to ${res.masked_email}.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not send transfer OTP email.";
      setOtpError(msg);
      toast.error(msg);
    } finally {
      setIsEmailingOtp(false);
    }
  };

  const handleConfirmOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingOtpTransfer || sendMutation.isPending) return;

    const cleanOtp = otpCode.replace(/\D/g, "");
    if (cleanOtp.length !== 6) {
      setOtpError("Enter the 6-digit transfer OTP.");
      return;
    }
    setOtpError(null);

    try {
      const tx = await sendMutation.mutateAsync({
        transferType: pendingOtpTransfer.transferType,
        recipientName: pendingOtpTransfer.recipientName,
        bankName: pendingOtpTransfer.bankName,
        accountNumber: pendingOtpTransfer.accountNumber,
        routingNumber: pendingOtpTransfer.routingNumber,
        swiftBic: pendingOtpTransfer.swiftBic,
        iban: pendingOtpTransfer.iban,
        amount: pendingOtpTransfer.amount,
        memo: pendingOtpTransfer.memo,
        pin: pendingOtpTransfer.pin,
        otpCode: cleanOtp,
      });
      setPendingOtpTransfer(null);
      if (tx.status === "completed") {
        toast.success("Transfer completed successfully.");
      } else if (tx.status === "failed") {
        toast.error("Transfer declined.");
      } else {
        toast.success("Transfer submitted and pending confirmation.");
      }
      onSent(tx);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not complete transfer. Please try again.";
      if (msg.toLowerCase().includes("pin")) {
        setPin("");
        setPendingOtpTransfer(null);
        setFormError(msg);
      } else {
        setOtpError(msg);
      }
      toast.error(msg);
    }
  };

  return (
    <>
      <Card className="mx-auto w-full max-w-2xl rounded-2xl">
        <CardHeader className="border-b pb-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="font-heading text-lg font-semibold">Send money</CardTitle>
            <div className="flex items-center gap-2.5 rounded-xl border bg-muted/40 px-3.5 py-2">
              <span className="bg-brand-gradient grid size-8 shrink-0 place-items-center rounded-full text-white">
                <Landmark className="size-4" aria-hidden="true" />
              </span>
              <div className="text-right">
                <div className="text-[11px] text-muted-foreground">Account balance</div>
                {accountsPending ? (
                  <Skeleton className="mt-0.5 h-4 w-24" />
                ) : (
                  <div className="font-heading text-sm font-semibold">
                    <Money amount={availableBalance} currency={siteConfig.defaultCurrency} sensitive />
                  </div>
                )}
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-6">
          <form onSubmit={handlePrepareTransfer} className="flex flex-col gap-5">
            <Tabs
              value={transferType}
              onValueChange={(value) => {
                setTransferType(value as "local" | "wire");
                setFormError(null);
              }}
              className="w-full"
            >
              <TabsList className="grid w-full grid-cols-2 rounded-xl">
                <TabsTrigger value="local" className="rounded-lg">
                  Local Transfer
                </TabsTrigger>
                <TabsTrigger value="wire" className="rounded-lg">
                  Wire Transfer
                </TabsTrigger>
              </TabsList>
            </Tabs>

            {formError && (
              <div
                role="alert"
                className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
              >
                {formError}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="transfer-recipient">Recipient full name</Label>
              <Input
                id="transfer-recipient"
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder="Enter recipient fullname"
                className="h-10 rounded-xl"
                required
              />
            </div>

            {transferType === "local" ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="transfer-local-account">Recipient account number</Label>
                <Input
                  id="transfer-local-account"
                  type="text"
                  inputMode="numeric"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder="Enter the account number"
                  className="h-10 rounded-xl font-mono"
                  required
                />
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="transfer-bank">Bank name</Label>
                  <Input
                    id="transfer-bank"
                    type="text"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="Enter recipient bank name"
                    className="h-10 rounded-xl"
                    required
                  />
                </div>

                <div className="space-y-3 rounded-xl border bg-muted/25 p-4">
                  <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    USA &amp; Canada Recipients
                  </p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="transfer-routing">Routing number</Label>
                      <Input
                        id="transfer-routing"
                        type="text"
                        inputMode="numeric"
                        value={routingNumber}
                        onChange={(e) => setRoutingNumber(e.target.value)}
                        placeholder="Enter routing number"
                        className="h-10 rounded-xl font-mono"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="transfer-wire-account">Account number</Label>
                      <Input
                        id="transfer-wire-account"
                        type="text"
                        inputMode="numeric"
                        value={accountNumber}
                        onChange={(e) => setAccountNumber(e.target.value)}
                        placeholder="Enter account number"
                        className="h-10 rounded-xl font-mono"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border bg-muted/25 p-4">
                  <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    European Recipients
                  </p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="transfer-swift">SWIFT / BIC</Label>
                      <Input
                        id="transfer-swift"
                        type="text"
                        value={swiftBic}
                        onChange={(e) => setSwiftBic(e.target.value)}
                        placeholder="Enter SWIFT/BIC"
                        className="h-10 rounded-xl font-mono uppercase"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="transfer-iban">IBAN</Label>
                      <Input
                        id="transfer-iban"
                        type="text"
                        value={iban}
                        onChange={(e) => setIban(e.target.value)}
                        placeholder="Enter IBAN"
                        className="h-10 rounded-xl font-mono uppercase"
                      />
                    </div>
                  </div>
                </div>
              </>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="transfer-amount">Amount (USD)</Label>
              <Input
                id="transfer-amount"
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="h-11 rounded-xl font-heading text-lg font-medium"
                required
              />
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {QUICK_AMOUNTS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setAmount(preset.value)}
                    className={`rounded-lg border px-3 py-1 text-xs font-medium transition-colors ${
                      amount === preset.value
                        ? "border-primary bg-primary text-white"
                        : "border-border bg-muted/40 text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="transfer-memo">
                Memo <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="transfer-memo"
                type="text"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="Enter memo"
                className="h-10 rounded-xl"
                maxLength={160}
              />
            </div>

            <div className="flex flex-col gap-2 rounded-xl border bg-muted/25 p-4">
              <div className="flex items-center gap-2">
                <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
                <Label htmlFor="transfer-pin">Transaction PIN</Label>
              </div>
              <p className="text-xs text-muted-foreground">
                Enter your 4-digit transaction PIN to continue to OTP authorization.
              </p>
              <div className="pt-1">
                <PinBoxesInput
                  id="transfer-pin"
                  value={pin}
                  onChange={setPin}
                  disabled={sendMutation.isPending}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
              <span>Transfer fee</span>
              <span className="font-semibold text-foreground">$0.00</span>
            </div>

            <Button
              type="submit"
              size="lg"
              disabled={sendMutation.isPending || accountsPending}
              className="h-11 w-full rounded-xl font-semibold"
            >
              Continue to OTP Verification
              <ArrowRight className="ml-2 size-4" />
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* 6-Digit Transfer OTP Authorization Dialog */}
      <ResponsiveModal
        open={pendingOtpTransfer !== null}
        onOpenChange={(open) => {
          if (!open && !sendMutation.isPending) setPendingOtpTransfer(null);
        }}
        dismissible={!sendMutation.isPending}
      >
        <ResponsiveModalContent className="max-md:px-4">
          {pendingOtpTransfer && (
            <>
              <ResponsiveModalHeader className="max-md:px-0">
                <ResponsiveModalDescription>
                  {pendingOtpTransfer.transferType === "local" ? "Local Transfer" : "Wire Transfer"}
                </ResponsiveModalDescription>
                <ResponsiveModalTitle className="font-heading text-4xl font-bold tracking-tight">
                  <Money amount={pendingOtpTransfer.amount} currency={siteConfig.defaultCurrency} />
                </ResponsiveModalTitle>
              </ResponsiveModalHeader>

              <dl className="flex flex-col text-sm">
                <div className="flex items-center justify-between gap-6 border-b border-dashed py-2.5">
                  <dt className="text-muted-foreground">To</dt>
                  <dd className="text-right font-medium">{pendingOtpTransfer.recipientName}</dd>
                </div>
                <div className="flex items-center justify-between gap-6 border-b border-dashed py-2.5">
                  <dt className="text-muted-foreground">Bank</dt>
                  <dd className="text-right font-medium">{pendingOtpTransfer.bankName}</dd>
                </div>
                {pendingOtpTransfer.accountNumber && (
                  <div className="flex items-center justify-between gap-6 border-b border-dashed py-2.5">
                    <dt className="text-muted-foreground">Account</dt>
                    <dd className="text-right font-mono">{pendingOtpTransfer.accountNumber}</dd>
                  </div>
                )}
                {pendingOtpTransfer.iban && (
                  <div className="flex items-center justify-between gap-6 border-b border-dashed py-2.5">
                    <dt className="text-muted-foreground">IBAN</dt>
                    <dd className="text-right font-mono">{pendingOtpTransfer.iban}</dd>
                  </div>
                )}
                {pendingOtpTransfer.memo && (
                  <div className="flex items-center justify-between gap-6 border-b border-dashed py-2.5">
                    <dt className="text-muted-foreground">Memo</dt>
                    <dd className="text-right">{pendingOtpTransfer.memo}</dd>
                  </div>
                )}
              </dl>

              <form onSubmit={handleConfirmOtp} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="transfer-otp" className="inline-flex items-center gap-1.5">
                      <ShieldCheck className="size-4 text-primary" />
                      6-Digit Transfer OTP
                    </Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isEmailingOtp || sendMutation.isPending}
                      onClick={handleEmailOtp}
                      className="h-7 px-2 text-xs text-primary hover:text-primary"
                    >
                      {isEmailingOtp ? (
                        <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                      ) : (
                        <Mail className="mr-1.5 size-3.5" />
                      )}
                      Send OTP to email
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Enter your 6-digit transfer authorization OTP, or request it to your account email.
                  </p>
                  <InputOTP
                    id="transfer-otp"
                    maxLength={6}
                    value={otpCode}
                    onChange={setOtpCode}
                    autoFocus
                    containerClassName="justify-center py-2"
                  >
                    <InputOTPGroup>
                      <InputOTPSlot index={0} className="size-11 text-lg" />
                      <InputOTPSlot index={1} className="size-11 text-lg" />
                      <InputOTPSlot index={2} className="size-11 text-lg" />
                    </InputOTPGroup>
                    <InputOTPSeparator />
                    <InputOTPGroup>
                      <InputOTPSlot index={3} className="size-11 text-lg" />
                      <InputOTPSlot index={4} className="size-11 text-lg" />
                      <InputOTPSlot index={5} className="size-11 text-lg" />
                    </InputOTPGroup>
                  </InputOTP>
                </div>

                {otpError && (
                  <p role="alert" className="text-sm text-destructive text-center">
                    {otpError}
                  </p>
                )}

                <ResponsiveModalFooter className="max-md:px-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={() => setPendingOtpTransfer(null)}
                    disabled={sendMutation.isPending}
                  >
                    Edit details
                  </Button>
                  <Button type="submit" size="lg" disabled={sendMutation.isPending}>
                    {sendMutation.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}
                    {sendMutation.isPending ? "Authorizing..." : "Authorize & Send"}
                  </Button>
                </ResponsiveModalFooter>
              </form>
            </>
          )}
        </ResponsiveModalContent>
      </ResponsiveModal>
    </>
  );
}
