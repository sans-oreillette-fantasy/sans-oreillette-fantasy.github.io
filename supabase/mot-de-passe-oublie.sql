-- Un ami a oublié son mot de passe : remplace les deux valeurs, puis « Run » dans Supabase > SQL Editor.
-- Il pourra ensuite le changer lui-même dans « Mon compte ».
update auth.users
set encrypted_password = extensions.crypt('nouveau-mot-de-passe', extensions.gen_salt('bf'))
where email = lower('ami@exemple.fr')
returning email as compte_modifie;
