# Sourced by the MySQL image entrypoint on an empty data volume.
case "$OMI_RUNTIME_PASSWORD" in
  ''|*[!a-zA-Z0-9_-]*) echo 'Use a nonempty URL-safe runtime password' >&2; return 1 ;;
esac
case "$MYSQL_DATABASE" in
  ''|*[!a-zA-Z0-9_]*) echo 'Invalid database identifier' >&2; return 1 ;;
esac
docker_process_sql <<SQL
CREATE USER IF NOT EXISTS 'omi_app'@'%' IDENTIFIED BY '$OMI_RUNTIME_PASSWORD';
GRANT SELECT, INSERT, UPDATE, DELETE ON \`$MYSQL_DATABASE\`.* TO 'omi_app'@'%';
SQL
