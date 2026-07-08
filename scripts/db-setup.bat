@echo off
echo Creating database trustable...
psql -U postgres -c "CREATE DATABASE trustable;" 2>nul || echo Database already exists

echo Running schema...
psql -U postgres -d trustable -f schema.sql

echo Running seed data...
psql -U postgres -d trustable -f seed.sql

echo Done! Database is ready.
echo Tables created:
psql -U postgres -d trustable -c "\dt" | findstr "public"
