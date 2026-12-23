-- Runs once, when the MySQL volume is created: the database of the tests.
CREATE DATABASE IF NOT EXISTS jobs_test;
GRANT ALL PRIVILEGES ON jobs_test.* TO 'jobs'@'%';
