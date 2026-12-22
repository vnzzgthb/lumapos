'use client';

import { useEffect, useState } from "react";

interface NumericInputProps {
  value: number;
  onChange: (value: number) => void;
  allowDecimal?: boolean;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}

/**
 * Input nominal tanpa tombol naik-turun dan tanpa angka 0 lengket saat dikosongkan.
 */
export function NumericInput({
  value,
  onChange,
  allowDecimal = false,
  placeholder = "0",
  className = "",
  disabled = false,
}: NumericInputProps) {
  const [focused, setFocused] = useState(false);
  const [raw, setRaw] = useState<string>(() => (value === 0 ? "" : String(value)));

  useEffect(() => {
    if (!focused) {
      setRaw(value === 0 ? "" : String(value));
    }
  }, [value, focused]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target.value;
    const cleaned = allowDecimal
      ? input.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1")
      : input.replace(/\D/g, "");
    const stripped =
      cleaned.length > 1 && cleaned.startsWith("0") && !cleaned.startsWith("0.")
        ? cleaned.replace(/^0+/, "") || "0"
        : cleaned;
    setRaw(stripped);
    if (stripped === "" || stripped === ".") {
      onChange(0);
      return;
    }
    const parsed = Number(stripped);
    if (Number.isFinite(parsed)) {
      onChange(parsed);
    }
  };

  return (
    <input
      type="text"
      inputMode={allowDecimal ? "decimal" : "numeric"}
      disabled={disabled}
      value={raw}
      placeholder={placeholder}
      onFocus={(e) => {
        setFocused(true);
        if (value === 0) setRaw("");
        e.currentTarget.select();
      }}
      onBlur={() => {
        setFocused(false);
        setRaw(value === 0 ? "" : String(value));
      }}
      onChange={handleChange}
      className={className}
    />
  );
}
