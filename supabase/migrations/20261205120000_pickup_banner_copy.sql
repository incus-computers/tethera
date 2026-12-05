begin;

-- Replace the exact previous seed copy, preserving each field merchants have edited.
update public.promotional_banners
set description = 'Flagship allocation from ASUS Indonesia with an integrated liquid cooling loop and 360mm radiator. Click & Collect is available after confirmation.'
where id = 'banner-2'
  and description = 'Flagship allocation from ASUS Indonesia. Integrated liquid cooling loop with 360mm radiator ready for 60-minute pickup or express dispatch.';

update public.promotional_banners
set highlight = 'Click & Collect at Mangga Dua after confirmation'
where id = 'banner-3'
  and highlight = 'Ready for Pickup at Mangga Dua in 60 Minutes';

update public.promotional_banners
set description = 'Direct factory-sealed stock from ASUS ROG, MSI, and Gigabyte. Order online for delivery or collection once the store confirms readiness.'
where id = 'banner-3'
  and description = 'Direct factory-sealed stock from ASUS ROG, MSI, and Gigabyte. Reserve online with instant post-payment stock lock, or have your custom GPU setup assembled same-day.';

update public.promotional_banners
set title = 'In-Store Click & Collect'
where id = 'banner-6'
  and title = '60-Minute In-Store Click & Collect';

update public.promotional_banners
set description = 'Order online and wait for pickup confirmation before visiting the Incus Store at Mangga Dua Mall (Lt. 3 No. 36). Bring your 4-digit pickup code when you collect.'
where id = 'banner-6'
  and description = 'Need parts right away? Order before 4:00 PM for 60-minute pickup from our Mangga Dua Mall Store (Lt. 3 No. 36). Secure 4-digit pickup PIN sent straight to your WhatsApp and Email upon payment.';

insert into public.application_schema_versions(version)
values ('20261205120000_pickup_banner_copy') on conflict (version) do nothing;

commit;
