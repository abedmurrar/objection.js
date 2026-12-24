-- Runs once, when the MySQL volume is created: the database of the tests.
CREATE DATABASE IF NOT EXISTS admin_test;
GRANT ALL PRIVILEGES ON admin_test.* TO 'admin'@'%';
