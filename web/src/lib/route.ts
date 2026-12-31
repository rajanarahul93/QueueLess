/** The letters at the front of a token, such as A in A-013. */
export const prefixOf = (token: string): string => token.split('-')[0]!;

/**
 * Which of the five colours in styles.css a doctor's line uses, from their token letters.
 * shortcut: a sixth doctor shares a colour with the first, so the letter is always shown too. Add colours if a clinic
 * needs more.
 * While a doctor is still loading there is no letter yet, and the first colour is used.
 */
export const routeOf = (tokenOrPrefix: string): number => ((prefixOf(tokenOrPrefix).charCodeAt(0) || 65) - 65) % 5;
