#!/usr/bin/env bash
# MCP-17 — banco local e isolado para os testes de paginação: PostgreSQL + API de dados (PostgREST),
# só com a estrutura das tabelas e dados fictícios. Nada aqui toca o banco do SoMA+.
#
# Uso (na raiz do projeto):
#   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start
#   MCP17_URL=http://127.0.0.1:55480 MCP17_PG="postgresql://postgres@127.0.0.1:55432/mcp17" bun e2e/mcp/paginacao.ts
#   nix shell nixpkgs#postgresql_16 -c bash e2e/mcp/paginacao-ambiente.sh stop
# MCP-18 (idempotência): start com os arquivos de e2e/mcp/idempotencia.ts (ver o cabeçalho dele).
set -euo pipefail
# As variáveis de conexão do ambiente (PG*) apontam para outro banco: são descartadas aqui.
for v in $(compgen -e | grep "^PG" || true); do unset "$v"; done
DIR=${MCP17_DIR:-/tmp/mcp17}; DBPORT=55432; APIPORT=55480
SECRET="segredo-local-de-teste-com-mais-de-32-caracteres"   # só vale neste banco local
HERE="$(cd "$(dirname "$0")" && pwd)"
as_pg() { if [ "$(id -u)" = 0 ]; then setpriv --reuid=65534 --regid=65534 --clear-groups env HOME="$DIR" "$@"; else "$@"; fi; }

case "${1:-start}" in
  stop)
    [ -f "$DIR/postgrest.pid" ] && kill "$(cat "$DIR/postgrest.pid")" 2>/dev/null || true
    [ -d "$DIR/pg" ] && as_pg pg_ctl -D "$DIR/pg" -m fast stop >/dev/null 2>&1 || true
    rm -rf "$DIR"; echo "ambiente removido" ;;
  start)
    # Uma subida anterior que parou no meio deixa o banco local ligado: desliga antes de recomeçar.
    [ -f "$DIR/postgrest.pid" ] && kill "$(cat "$DIR/postgrest.pid")" 2>/dev/null || true
    [ -d "$DIR/pg" ] && as_pg pg_ctl -D "$DIR/pg" -m immediate stop >/dev/null 2>&1 || true
    rm -rf "$DIR"; mkdir -p "$DIR"; [ "$(id -u)" = 0 ] && chown 65534:65534 "$DIR"
    as_pg initdb -D "$DIR/pg" -U postgres --auth=trust --locale=C.UTF-8 -E UTF8 >/dev/null
    as_pg pg_ctl -D "$DIR/pg" -o "-p $DBPORT -k $DIR -c listen_addresses=127.0.0.1 -c fsync=off" -l "$DIR/pg.log" -w start >/dev/null
    P="psql -v ON_ERROR_STOP=1 -q -h 127.0.0.1 -p $DBPORT -U postgres"
    $P -c "create database mcp17"
    $P -d mcp17 -c "create role anon nologin; create role authenticated nologin; create role service_role nologin; create role authenticator login noinherit; grant anon, authenticated to authenticator;"
    shift || true
    # Sem argumentos: massa da paginação (MCP-17). Com argumentos: os arquivos .sql informados, na ordem (MCP-18).
    [ "$#" -gt 0 ] || set -- "$HERE/fixtures/paginacao-esquema.sql" "$HERE/fixtures/paginacao-apoio.sql"
    for f in "$@"; do $P -d mcp17 -f "$f"; done
    $P -d mcp17 -c "grant usage on schema public to anon, authenticated; grant select, insert, update, delete on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated; notify pgrst, 'reload schema';"
    cat > "$DIR/postgrest.conf" <<CONF
db-uri = "postgres://authenticator@127.0.0.1:$DBPORT/mcp17"
db-schemas = "public"
db-anon-role = "anon"
db-max-rows = 1000
jwt-secret = "$SECRET"
server-host = "127.0.0.1"
server-port = $APIPORT
CONF
    nohup postgrest "$DIR/postgrest.conf" > "$DIR/postgrest.log" 2>&1 &
    echo $! > "$DIR/postgrest.pid"
    for _ in $(seq 1 50); do curl -sf "http://127.0.0.1:$APIPORT/" >/dev/null && break; sleep 0.2; done
    curl -sf "http://127.0.0.1:$APIPORT/" >/dev/null && echo "ambiente pronto: API em :$APIPORT, banco em :$DBPORT" ;;
esac
