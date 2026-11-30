SET LOCAL statement_timeout = '15min'
select "id", "recipient_user_id" from "shares" where ("shares"."owner_user_id" = $1 and "shares"."revoked_at" is null and ("shares"."device_ids" is null or "shares"."device_ids" @> $2))
update "shares" set "device_ids" = array_remove("shares"."device_ids", $1::uuid) where ("shares"."owner_user_id" = $2 and "shares"."device_ids" @> $3)
update "share_links" set "device_ids" = array_remove("share_links"."device_ids", $1::uuid) where ("share_links"."owner_user_id" = $2 and "share_links"."device_ids" @> $3)
delete from "devices" where "devices"."id" = $1
update "api_tokens" set "device_ids" = array_remove("api_tokens"."device_ids", $1::uuid) where ("api_tokens"."user_id" = $2 and $3::uuid = ANY("api_tokens"."device_ids"))

SET LOCAL statement_timeout = '15min'
select "id", "owner_user_id", "recipient_user_id" from "shares" where ("shares"."revoked_at" is null and ("shares"."owner_user_id" = $1 or "shares"."recipient_user_id" = $2))
delete from "users" where "users"."id" = $1
