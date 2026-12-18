/** Só os dígitos de um texto (CPF, telefone…). */
export const soDigitos = (s: string) => s.replace(/\D/g, '');

/** CPF com 11 dígitos e os dois dígitos verificadores certos (rejeita sequências como 111.111.111-11). */
export function cpfValido(cpf: string) {
  const d = soDigitos(cpf);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n: number) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

/** O texto digitado parece um CPF completo (só números, pontos, traço e espaços, com 11 dígitos). */
export const pareceCpf = (s: string) => /^[\d.\-\s]+$/.test(s.trim()) && soDigitos(s).length === 11;
