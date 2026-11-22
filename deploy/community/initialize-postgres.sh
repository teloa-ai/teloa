#!/bin/sh
set -eu
TELOA_BUSINESS_PASSWORD="$(cat /run/teloa/database/business-password)"
TELOA_TEMPORAL_PASSWORD="$(cat /run/teloa/database/temporal-password)"
export TELOA_BUSINESS_PASSWORD TELOA_TEMPORAL_PASSWORD
psql --username "$POSTGRES_USER" --dbname postgres --set ON_ERROR_STOP=1 <<'SQL'
\getenv business_password TELOA_BUSINESS_PASSWORD
\getenv temporal_password TELOA_TEMPORAL_PASSWORD
CREATE ROLE teloa_business LOGIN PASSWORD :'business_password';
CREATE ROLE teloa_temporal LOGIN PASSWORD :'temporal_password';
CREATE DATABASE teloa OWNER teloa_business;
CREATE DATABASE temporal OWNER teloa_temporal;
CREATE DATABASE temporal_visibility OWNER teloa_temporal;
REVOKE CONNECT ON DATABASE teloa FROM PUBLIC;
REVOKE CONNECT ON DATABASE temporal FROM PUBLIC;
REVOKE CONNECT ON DATABASE temporal_visibility FROM PUBLIC;
SQL
