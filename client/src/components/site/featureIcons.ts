/** Iconos de las ventajas o servicios (módulo «Ventajas o servicios»): la lista cerrada de shared/studio/modules.ts. Un icono desconocido no rompe la página. */
import {
  Award, Calendar, Check, Clock, Heart, Leaf, MapPin, Phone, Shield, Smile, Sparkles, Star, Crown, Tags, Truck, UserCog, Users, Wallet, Zap, type LucideIcon,
} from "lucide-react";

export const FEATURE_ICON_COMPONENTS: Record<string, LucideIcon> = {
  sparkles: Sparkles, check: Check, star: Star, heart: Heart, shield: Shield, clock: Clock, truck: Truck, users: Users, phone: Phone,
  map: MapPin, leaf: Leaf, award: Award, zap: Zap, smile: Smile, calendar: Calendar, wallet: Wallet,
  tag: Tags, crown: Crown, usercog: UserCog,
};
