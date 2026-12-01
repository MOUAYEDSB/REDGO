import React from 'react';
import { Image, ImageSourcePropType, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export const MARKET_CATEGORY_ICON_IMAGES: Record<string, ImageSourcePropType> = {
  'boissons-eaux': require('../assets/market-categories/boissons-eaux.png'),
  'epicerie-salee': require('../assets/market-categories/epicerie-salee.png'),
  'epicerie-sucree': require('../assets/market-categories/epicerie-sucree.png'),
  boulangerie: require('../assets/market-categories/boulangerie.png'),
  'produits-laitiers': require('../assets/market-categories/produits-laitiers.png'),
  'fruits-legumes': require('../assets/market-categories/fruits-legumes.png'),
  'hygiene-beaute': require('../assets/market-categories/hygiene-beaute.png'),
};

export function resolveMarketCategoryIconKey(nameOrSlug: string): string {
  const norm = (nameOrSlug || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  if (norm === 'all' || norm === 'tous') return 'all';
  if (norm.includes('hygiene') || norm.includes('beaute') || norm.includes('soin')) return 'hygiene-beaute';
  if (norm.includes('boisson') || /\beaux?\b/.test(norm) || norm.includes('jus') || norm.includes('soda')) return 'boissons-eaux';
  if (norm.includes('salee') || norm.includes('sale')) return 'epicerie-salee';
  if (norm.includes('sucree') || norm.includes('sucre') || norm.includes('snack')) return 'epicerie-sucree';
  if (norm.includes('boulangerie') || norm.includes('pain') || norm.includes('viennois')) return 'boulangerie';
  if (norm.includes('lait') || norm.includes('fromage') || norm.includes('cremerie')) return 'produits-laitiers';
  if (norm.includes('fruit') || norm.includes('legume') || norm.includes('primeur')) return 'fruits-legumes';
  return norm;
}

export function getMarketCategoryIconImage(nameOrSlug: string): ImageSourcePropType | null {
  const key = resolveMarketCategoryIconKey(nameOrSlug);
  return MARKET_CATEGORY_ICON_IMAGES[key] ?? null;
}

export function MarketCategoryNeonIcon({
  category,
  size = 48,
  active = false,
}: {
  category: string;
  size?: number;
  active?: boolean;
}) {
  const image = getMarketCategoryIconImage(category);

  if (!image) {
    return (
      <View
        style={[
          styles.fallbackCircle,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            borderColor: active ? '#FF202A' : '#3F3F46',
          },
        ]}
      >
        <Ionicons name="apps-outline" size={Math.round(size * 0.45)} color={active ? '#FF202A' : '#E4E4E7'} />
      </View>
    );
  }

  return (
    <View
      style={[
        styles.iconWrap,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          borderColor: active ? '#FF202A' : 'rgba(255, 32, 42, 0.35)',
        },
      ]}
    >
      <Image
        source={image}
        style={{ width: size - 2, height: size - 2, borderRadius: (size - 2) / 2 }}
        resizeMode="cover"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  iconWrap: {
    backgroundColor: '#050507',
    borderWidth: 1.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackCircle: {
    backgroundColor: '#18181F',
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
