#!/bin/bash
# Usage: ./scripts/db-reset.sh
# Drops and recreates the database from scratch

echo "WARNING: This will DELETE ALL DATA in the trustable database!"
read -p "Are you sure? (y/n) " -n 1 -r
echo
if [[ $REPLY =~ ^[Yy]$ ]]; then
    echo "Dropping database..."
    psql -U postgres -c "DROP DATABASE IF EXISTS trustable;"

    echo "Creating fresh database..."
    psql -U postgres -c "CREATE DATABASE trustable;"

    echo "Running schema..."
    psql -U postgres -d trustable -f schema.sql

    echo "Running seed data..."
    psql -U postgres -d trustable -f seed.sql

    echo "Done! Database has been reset."
fi
