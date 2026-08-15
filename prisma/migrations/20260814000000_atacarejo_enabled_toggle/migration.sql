-- Permite esconder o campo Atacarejo no cadastro de produto quando a loja
-- não usa esse nível de preço. Default true preserva o comportamento atual
-- (visível) para todos os registros existentes.

ALTER TABLE "CompanySettings" ADD COLUMN IF NOT EXISTS "atacarejoEnabled" BOOLEAN DEFAULT true;
