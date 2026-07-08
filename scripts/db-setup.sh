#!/bin/bash
# Usage: ./scripts/db-setup.sh
# Creates the trustable database and runs schema + seed

echo "Creating database trustable..."
psql -U postgres -c "CREATE DATABASE trustable;" 2>/dev/null || echo "Database already exists"

echo "Running schema..."
psql -U postgres -d trustable -f schema.sql

echo "Running seed data..."
psql -U postgres -d trustable -f seed.sql

echo "Done! Database is ready."
echo "Tables created:"
psql -U postgres -d trustable -c "\dt" | grep "public"
