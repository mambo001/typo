// Lowercase letters and digits, minus the ones that are easy to confuse.
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

export function randomCode(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}
