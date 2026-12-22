-- Runs once, when the MySQL volume is created: the database of the tests.
CREATE DATABASE IF NOT EXISTS movies_test;
GRANT ALL PRIVILEGES ON movies_test.* TO 'movies'@'%';
