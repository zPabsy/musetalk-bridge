#!/bin/bash
# Pasang atau perbarui Muse Talk Bridge di VPS (Ubuntu, nginx + Postgres + certbot sudah ada).
# Jalankan sebagai root dari folder repo: bash server/install.sh
# Aman dijalankan ulang: rahasia, akun admin, dan data chat tidak ditimpa.
set -euo pipefail
cd "$(dirname "$0")/.."

# Domain tidak ditulis di repo: berikan sekali lewat DOMAIN=..., lalu diingat di /etc/musebridge/domain.
DOMAIN="${DOMAIN:-$(cat /etc/musebridge/domain 2> /dev/null || true)}"
if ! [[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
  echo "ERR: jalankan dengan domainmu, misalnya: DOMAIN=muse.contoh.com bash server/install.sh" >&2
  exit 1
fi
PGRST_VERSION=v16.7
ADMIN_NAME="${ADMIN_NAME:-Owner}"
CONF=/etc/musebridge/postgrest.conf
SITE=/etc/nginx/sites-available/$DOMAIN

psql_su() { sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 "$@"; }

# Pasang config site; bila nginx -t gagal, kembalikan yang lama supaya site lain tidak ikut rusak.
put_site() {
  [ -f "$SITE" ] && cp "$SITE" "$SITE.bak"
  cat > "$SITE"
  ln -sf "$SITE" "/etc/nginx/sites-enabled/$DOMAIN"
  if ! nginx -t; then
    if [ -f "$SITE.bak" ]; then mv "$SITE.bak" "$SITE"; else rm -f "$SITE" "/etc/nginx/sites-enabled/$DOMAIN"; fi
    echo "ERR: config nginx gagal diuji, config lama dikembalikan" >&2
    exit 1
  fi
  rm -f "$SITE.bak"
  systemctl reload nginx
}

echo "== user dan folder"
id musebridge > /dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin musebridge
install -d -m 750 -o root -g musebridge /etc/musebridge
echo "$DOMAIN" > /etc/musebridge/domain
install -d -m 755 /var/www/musebridge /var/www/musebridge-acme
install -d -m 750 -o www-data -g www-data /var/lib/musebridge /var/lib/musebridge/files /var/lib/musebridge/tmp

echo "== PostgREST $PGRST_VERSION"
if ! /usr/local/bin/postgrest --version 2> /dev/null | grep -q "${PGRST_VERSION#v}"; then
  tmp="$(mktemp -d)"
  curl -fsSL -o "$tmp/pgrst.tar.xz" \
    "https://github.com/PostgREST/postgrest/releases/download/$PGRST_VERSION/postgrest-$PGRST_VERSION-linux-static-x86-64.tar.xz"
  tar -xJf "$tmp/pgrst.tar.xz" -C "$tmp"
  install -m 755 "$tmp/postgrest" /usr/local/bin/postgrest
  rm -rf "$tmp"
fi

echo "== database"
psql_su -tAc "select 1 from pg_database where datname = 'musebridge'" | grep -q 1 \
  || sudo -u postgres createdb musebridge
psql_su -d musebridge < server/schema.sql

if [ ! -f "$CONF" ]; then
  echo "== rahasia baru (sekali saja)"
  db_pass="$(openssl rand -hex 24)"
  jwt_secret="$(openssl rand -hex 32)"
  psql_su -d musebridge <<SQL
alter role mb_authenticator password '$db_pass';
insert into mb_private.settings (k, v) values ('jwt_secret', '$jwt_secret')
on conflict (k) do update set v = excluded.v;
SQL
  (
    umask 077
    cat > "$CONF" <<EOF
db-uri = "postgres://mb_authenticator:$db_pass@127.0.0.1:5432/musebridge"
db-schemas = "public"
db-anon-role = "mb_anon"
db-pre-request = "mb_private.check_token"
jwt-secret = "$jwt_secret"
openapi-mode = "disabled"
server-host = "127.0.0.1"
server-port = 3020
EOF
  )
  chown root:musebridge "$CONF"
  chmod 640 "$CONF"
fi

if [ -z "$(psql_su -d musebridge -tAc "select 1 from mb_private.accounts where role = 'mb_admin'")" ]; then
  echo "== akun admin $ADMIN_NAME"
  admin_pass="$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-20)"
  psql_su -d musebridge -v n="$ADMIN_NAME" > /dev/null <<SQL
select mb_private.set_admin(:'n', '$admin_pass');
SQL
  (
    umask 077
    printf 'Muse Talk Bridge (https://%s)\nNama: %s\nPassword: %s\nGanti dengan: mb-admin password\n' \
      "$DOMAIN" "$ADMIN_NAME" "$admin_pass" > /root/musebridge-admin.txt
  )
  echo "   password admin disimpan di /root/musebridge-admin.txt"
fi

echo "== PostgREST service"
install -m 644 server/musebridge-postgrest.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --quiet musebridge-postgrest
systemctl restart musebridge-postgrest

echo "== web, cron, mb-admin"
install -m 644 index.html app.js styles.css /var/www/musebridge/
# Muse mengunduh bridge dari sini (tanpa rahasia; token ada di config masing-masing).
install -d -m 755 /var/www/musebridge/bridge
install -m 644 bridge.sh stage2_bridge.py /var/www/musebridge/bridge/
install -m 644 server/musebridge.cron /etc/cron.d/musebridge
install -m 755 server/mb-admin /usr/local/bin/mb-admin
install -d -m 755 /usr/local/share/musebridge
install -m 644 server/PESAN_MUSE.md /usr/local/share/musebridge/

echo "== nginx"
cf_v4="$(curl -fsS https://www.cloudflare.com/ips-v4)"
cf_v6="$(curl -fsS https://www.cloudflare.com/ips-v6)"
if [ -z "$cf_v4" ] || [ -z "$cf_v6" ]; then echo "ERR: daftar IP Cloudflare kosong" >&2; exit 1; fi
{
  for range in $cf_v4 $cf_v6; do echo "set_real_ip_from $range;"; done
  echo "real_ip_header CF-Connecting-IP;"
} > /etc/nginx/snippets/musebridge-cf-realip.conf

if [ ! -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  echo "== sertifikat pertama (certbot webroot)"
  put_site <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    location /.well-known/acme-challenge/ { root /var/www/musebridge-acme; }
    location / { return 404; }
}
EOF
  certbot certonly --webroot -w /var/www/musebridge-acme -d "$DOMAIN" --non-interactive --agree-tos
fi

sed "s/__DOMAIN__/$DOMAIN/g" server/nginx-muse.conf | put_site

echo "== selesai: https://$DOMAIN"
