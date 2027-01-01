// Matches validator.normalizeEmail() default behavior for Gmail/Googlemail
// while preserving non-email usernames and trimming/lowercasing consistently.
export const normalizeEmailAddress = (email) => {
  if (typeof email !== 'string') return '';
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf('@');
  if (atIndex === -1) return trimmed;

  const localPart = trimmed.slice(0, atIndex);
  let domain = trimmed.slice(atIndex + 1);

  if (domain === 'googlemail.com') {
    domain = 'gmail.com';
  }

  if (domain === 'gmail.com') {
    const withoutSubaddress = localPart.split('+')[0];
    const withoutDots = withoutSubaddress.replace(/\./g, '');
    return `${withoutDots}@gmail.com`;
  }

  return `${localPart}@${domain}`;
};

export const normalizeIdentifier = (identifier) => {
  if (typeof identifier !== 'string') return '';
  const trimmed = identifier.trim().toLowerCase();
  return trimmed.includes('@') ? normalizeEmailAddress(trimmed) : trimmed;
};
