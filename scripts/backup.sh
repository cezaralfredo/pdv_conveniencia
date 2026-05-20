#!/bin/bash
# ============================================================
# BACKUP COMPLETO DO BANCO — Geladão Sul PDV
# Executar ANTES de qualquer migration ou atualização do servidor.
#
# Uso:
#   bash scripts/backup.sh
#
# Requisitos:
#   - pg_dump disponível no PATH (vem com PostgreSQL)
#   - DATABASE_URL no ambiente OU edite PGHOST/PGPORT abaixo
# ============================================================

set -euo pipefail

# ── Configuração ────────────────────────────────────────────
PGHOST="${PGHOST:-db-bebidas}"
PGPORT="${PGPORT:-5432}"
PGUSER="${PGUSER:-postgres}"
PGPASSWORD="${PGPASSWORD:-Rset2023!}"
PGDATABASE="${PGDATABASE:-mr_bebidas}"

BACKUP_DIR="./backups"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_FILE="${BACKUP_DIR}/backup_${TIMESTAMP}.sql"
COUNTS_FILE="${BACKUP_DIR}/counts_${TIMESTAMP}.txt"

# ── Cria diretório de backup ─────────────────────────────────
mkdir -p "$BACKUP_DIR"

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  BACKUP GELADÃO SUL — $(date)"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
echo "🔌 Conectando em: $PGHOST:$PGPORT/$PGDATABASE"

export PGPASSWORD

# ── Conta registros antes do backup ─────────────────────────
echo ""
echo "📊 Contagem de registros no banco:"
PSQL="psql -h $PGHOST -p $PGPORT -U $PGUSER -d $PGDATABASE -t -c"

tee "$COUNTS_FILE" << COUNTS
Data/Hora: $(date)
Servidor: $PGHOST:$PGPORT/$PGDATABASE
COUNTS

for TABLE in "Product" "Customer" "Sale" "SaleItem" "CashRegister" "CashFlow" "User" "CompanySettings" "Category" "Unit" "ProductReturn" "InternalConsumption" "ManagerAuthLog"; do
  COUNT=$($PSQL "SELECT COUNT(*) FROM \"$TABLE\"" 2>/dev/null | tr -d ' ' || echo "N/A")
  echo "  $TABLE: $COUNT registros" | tee -a "$COUNTS_FILE"
done

echo ""
echo "📦 Gerando backup SQL completo..."
echo "   Arquivo: $BACKUP_FILE"

# ── pg_dump: backup completo do schema + dados ────────────────
pg_dump \
  -h "$PGHOST" \
  -p "$PGPORT" \
  -U "$PGUSER" \
  -d "$PGDATABASE" \
  --format=plain \
  --no-owner \
  --no-acl \
  --if-exists \
  --clean \
  --verbose \
  > "$BACKUP_FILE" 2>&1

BACKUP_SIZE=$(du -sh "$BACKUP_FILE" | cut -f1)

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  ✅ BACKUP CONCLUÍDO COM SUCESSO"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  Arquivo: $BACKUP_FILE"
echo "  Tamanho: $BACKUP_SIZE"
echo "  Contagens: $COUNTS_FILE"
echo ""
echo "  Para restaurar:"
echo "  psql -h $PGHOST -p $PGPORT -U $PGUSER -d $PGDATABASE < $BACKUP_FILE"
echo ""

# ── Backup específico das tabelas críticas (separados) ────────
echo "📋 Gerando backups individuais das tabelas críticas..."
for TABLE in "Product" "Customer" "Sale" "SaleItem" "CashRegister" "CashFlow" "User" "CompanySettings"; do
  TABLE_FILE="${BACKUP_DIR}/${TABLE,,}_${TIMESTAMP}.sql"
  pg_dump \
    -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$PGDATABASE" \
    --format=plain \
    --no-owner \
    --no-acl \
    --table="$TABLE" \
    --data-only \
    > "$TABLE_FILE" 2>/dev/null && echo "  ✅ $TABLE → $TABLE_FILE" || echo "  ⚠️  $TABLE não encontrada (normal se não existir)"
done

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  BACKUP FINALIZADO — $(date)"
echo "  Os arquivos estão em: $BACKUP_DIR/"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
