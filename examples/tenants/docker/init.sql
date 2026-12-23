-- Runs once, when the MySQL volume is created.

-- The control database of the tests.
CREATE DATABASE IF NOT EXISTS tenants_test;
GRANT ALL PRIVILEGES ON tenants_test.* TO 'tenants'@'%';

-- The app creates a database for each tenant, so its user may create, use and
-- drop the databases whose names start with the prefix, and no others. `_` is a
-- wildcard in a GRANT, so it's escaped.
GRANT ALL PRIVILEGES ON `tenant\_%`.* TO 'tenants'@'%';
GRANT ALL PRIVILEGES ON `test\_tenant\_%`.* TO 'tenants'@'%';
