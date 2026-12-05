# Permanent data

MySQL is the system of record. Flyway migrations are in [backend resources](../backend/src/main/resources/db/migration). Launch the backend with a reachable MySQL schema and Flyway applies the migrations automatically. Disable production DDL permissions for the runtime user after moving migrations into a separate release job.
