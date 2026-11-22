#!/bin/sh
set -eu
case "$1" in
  schema)
    SQL_PASSWORD="$(cat /run/teloa/temporal/password)"
    export SQL_PASSWORD SQL_HOST=database SQL_PORT=5432 SQL_USER=teloa_temporal SQL_PLUGIN=postgres12
    for schema in temporal visibility; do
      SQL_DATABASE=temporal
      if [ "$schema" = visibility ]; then SQL_DATABASE=temporal_visibility; fi
      export SQL_DATABASE
      temporal-sql-tool setup-schema -v 0
      temporal-sql-tool update-schema -d "/etc/temporal/schema/postgresql/v12/$schema/versioned"
    done
    ;;
  server)
    SQL_PASSWORD="$(cat /run/teloa/temporal/password)"
    TEMPORAL_BROADCAST_ADDRESS="$(hostname -i | awk '{print $1}')"
    export SQL_PASSWORD TEMPORAL_BROADCAST_ADDRESS
    exec temporal-server --config-file /etc/temporal/teloa.yaml --allow-no-auth start
    ;;
  namespace)
    export TEMPORAL_ADDRESS=temporal:7233
    if ! temporal operator namespace describe --namespace teloa >/dev/null 2>&1; then
      temporal operator namespace create --namespace teloa --retention 30d ||
        temporal operator namespace describe --namespace teloa >/dev/null
    fi
    ;;
  *) exit 2 ;;
esac
