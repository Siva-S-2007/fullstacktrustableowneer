@echo off
echo WARNING: This will DELETE ALL DATA in the trustable database!
set /p reply="Are you sure? (y/n) "
if /I "%reply%"=="Y" (
    echo Dropping database...
    psql -U postgres -c "DROP DATABASE IF EXISTS trustable;"

    echo Creating fresh database...
    psql -U postgres -c "CREATE DATABASE trustable;"

    echo Running schema...
    psql -U postgres -d trustable -f schema.sql

    echo Running seed data...
    psql -U postgres -d trustable -f seed.sql

    echo Done! Database has been reset.
)
