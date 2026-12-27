import { moneySign } from "@/lib/format";

/** A field for an amount, with the ad account's currency sign inside it ("$ 20"). */
export function MoneyInput({ currency, className = "", ...input }: { currency: string | null } & React.InputHTMLAttributes<HTMLInputElement>) {
  const sign = moneySign(currency);
  return (
    <span className={`relative block w-full ${className}`}>
      <input
        {...input}
        type="number"
        step="0.01"
        className="block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        // Room for the sign: "$" is one character, "CA$" three.
        style={sign ? { paddingLeft: `${1 + sign.length * 0.6}rem` } : undefined}
      />
      {sign && <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-gray-600" aria-hidden data-testid="money-sign">{sign}</span>}
    </span>
  );
}
