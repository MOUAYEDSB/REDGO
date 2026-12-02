-- Enable Supabase Realtime (postgres_changes) and REPLICA IDENTITY FULL
-- for all core client, driver, tracking, payment, and notification tables.

DO $$
DECLARE
  tbl text;
  realtime_tables text[] := ARRAY[
    'delivery_orders',
    'delivery_order_stops',
    'scooter_rides',
    'driver_missions',
    'delivery_driver_locations',
    'cash_payments',
    'driver_reviews',
    'user_notifications',
    'driver_profiles'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH tbl IN ARRAY realtime_tables LOOP
      IF EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = tbl
      ) THEN
        EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', tbl);

        IF NOT EXISTS (
          SELECT 1
          FROM pg_publication_tables
          WHERE pubname = 'supabase_realtime'
            AND schemaname = 'public'
            AND tablename = tbl
        ) THEN
          EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
        END IF;
      END IF;
    END LOOP;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'driver_missions'
  ) THEN
    EXECUTE 'DROP POLICY IF EXISTS "Drivers read open or assigned missions" ON public.driver_missions';
    EXECUTE 'CREATE POLICY "Drivers read open or assigned missions" ON public.driver_missions FOR SELECT TO authenticated USING (driver_id = auth.uid() OR driver_id IS NULL)';
  END IF;
END
$$;
