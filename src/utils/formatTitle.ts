const PRESERVE_ACRONYMS = new Set(["IRISH", "CPR", "TCM", "UK", "USA", "ID", "II", "III", "IV"]);

export function formatCertificateTitle(value: string | null | undefined): string {
  if (!value || typeof value !== "string") return "";
  return value
    .trim()
    .split(/\s+/)
    .map((word) => {
      if (!word) return "";
      const upper = word.toUpperCase();
      if (PRESERVE_ACRONYMS.has(upper)) {
        return upper;
      }
      if (word.startsWith("O'") && word.length > 2) {
        return "O'" + word.charAt(2).toUpperCase() + word.slice(3).toLowerCase();
      }
      if (word.startsWith("Mc") && word.length > 2) {
        return "Mc" + word.charAt(2).toUpperCase() + word.slice(3).toLowerCase();
      }
      if (word.includes("-")) {
        return word
          .split("-")
          .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : ""))
          .join("-");
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

