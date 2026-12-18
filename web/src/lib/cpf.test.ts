import { cpfValido, pareceCpf, soDigitos } from './cpf';

describe('cpf', () => {
  it('confere os dígitos verificadores', () => {
    expect(cpfValido('111.444.777-35')).toBe(true);
    expect(cpfValido('11144477735')).toBe(true);
    expect(cpfValido('111.444.777-36')).toBe(false);
    expect(cpfValido('111.111.111-11')).toBe(false);
    expect(cpfValido('1114447773')).toBe(false);
  });
  it('reconhece um CPF digitado e tira a máscara', () => {
    expect(pareceCpf('111.444.777-35')).toBe(true);
    expect(pareceCpf('Maria 11144477735')).toBe(false);
    expect(soDigitos('(84) 90000-0000')).toBe('84900000000');
  });
});
