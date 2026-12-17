// 密码策略：新密码（改密、重置、初始化）统一使用此校验。
export const MIN_PASSWORD_LENGTH = 12;

// 返回错误信息；通过则返回 null。
export function validateNewPassword(password: string, email?: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `新密码至少 ${MIN_PASSWORD_LENGTH} 位`;
  if (password.length > 256) return "新密码过长";
  if (new Set(password).size < 4) return "新密码字符过于单一";
  if (email && password.toLowerCase().includes(email.split("@")[0].toLowerCase()) && email.split("@")[0].length >= 3) {
    return "新密码不能包含邮箱名称";
  }
  return null;
}
