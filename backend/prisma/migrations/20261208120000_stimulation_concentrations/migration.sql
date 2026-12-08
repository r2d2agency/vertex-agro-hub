-- Tabela de concentrações de estimulação por empresa (concentração %, dosagem mL, relação).
CREATE TABLE "stimulation_concentrations" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "percent" DOUBLE PRECISION NOT NULL,
  "dose_ml" DOUBLE PRECISION NOT NULL,
  "ratio" TEXT NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "is_deleted" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "stimulation_concentrations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stimulation_concentrations_company_id_is_deleted_idx" ON "stimulation_concentrations"("company_id", "is_deleted");

ALTER TABLE "stimulation_concentrations"
  ADD CONSTRAINT "stimulation_concentrations_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Produtos de estimulação por empresa (podem ser desativados).
CREATE TABLE "stimulation_products" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "is_deleted" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "stimulation_products_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stimulation_products_company_id_is_deleted_idx" ON "stimulation_products"("company_id", "is_deleted");

ALTER TABLE "stimulation_products"
  ADD CONSTRAINT "stimulation_products_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
