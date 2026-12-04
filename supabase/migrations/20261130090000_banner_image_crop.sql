begin;

alter table public.promotional_banners
  add column image_crop jsonb,
  add constraint promotional_banner_image_crop_valid check (
    image_crop is null or case
      when jsonb_typeof(image_crop) = 'object'
        and jsonb_typeof(image_crop->'x') = 'number'
        and jsonb_typeof(image_crop->'y') = 'number'
        and jsonb_typeof(image_crop->'zoom') = 'number'
      then (image_crop->>'x')::numeric between 0 and 100
        and (image_crop->>'y')::numeric between 0 and 100
        and (image_crop->>'zoom')::numeric between 1 and 3
      else false
    end
  );

alter function public.write_staff_catalog(text,text,text,jsonb,jsonb) rename to write_staff_catalog_before_banner_crop;

create function public.write_staff_catalog(p_entity text, p_operation text, p_id text, p_patch jsonb, p_stock jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  actor jsonb := nullif(current_setting('app.staff_audit_actor', true), '')::jsonb;
  saved jsonb;
  previous_crop jsonb;
  crop jsonb;
begin
  if p_entity is distinct from 'banner' or p_operation not in ('create', 'update') or not (p_patch ? 'image_crop') then
    return public.write_staff_catalog_before_banner_crop(p_entity, p_operation, p_id, p_patch, p_stock);
  end if;
  if actor->>'role' is distinct from 'SUPER_ADMIN' then
    raise exception using errcode = '22023', message = 'Superadmin permission required to crop a banner.';
  end if;

  saved := public.write_staff_catalog_before_banner_crop(p_entity, p_operation, p_id, p_patch - 'image_crop', p_stock);
  if saved is null then return null; end if;
  previous_crop := nullif(saved->'image_crop', 'null'::jsonb);
  crop := nullif(p_patch->'image_crop', 'null'::jsonb);
  if previous_crop is distinct from crop then
    update public.promotional_banners b set image_crop = crop where b.id = p_id returning to_jsonb(b) into saved;
    insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, changed_fields)
    values (actor->>'id', actor->>'name', actor->>'role', 'BANNER_IMAGE_CROP_UPDATED', 'banner', p_id, array['image_crop']);
  end if;
  return saved;
end;
$$;

revoke all on function public.write_staff_catalog(text,text,text,jsonb,jsonb),
  public.write_staff_catalog_before_banner_crop(text,text,text,jsonb,jsonb) from public, anon, authenticated, service_role;

insert into public.application_schema_versions(version) values ('20261130090000_banner_image_crop');

commit;
